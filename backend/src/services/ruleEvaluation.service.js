import { EventEmitter } from 'node:events';
import { Subject } from 'rxjs';
import { filter, map, share } from 'rxjs/operators';
import { ruleService } from './rule.service.js';

/**
 * @typedef {Object} EvaluationResult
 * @property {boolean} matched - True if condition is met
 * @property {boolean} triggered - Alias for matched
 * @property {string} ruleId
 * @property {string} ruleName
 * @property {string} deviceId
 * @property {string} metric
 * @property {number} value - Actual telemetry value
 * @property {string} operator - Comparison operator
 * @property {number} threshold - Target threshold
 * @property {object|null} action - Configured action if matched
 * @property {string} reason - Detailed explanation of evaluation
 * @property {string} evaluatedAt - ISO timestamp of evaluation
 * @property {string} [telemetryTimestamp] - Original telemetry timestamp
 */

export class RuleEvaluationService extends EventEmitter {
  constructor(options = {}) {
    super();
    this.maxAlerts = options.maxAlerts || 500;

    /**
     * In-memory alert history ring buffer.
     * @type {Array<EvaluationResult>}
     */
    this.alerts = [];

    /**
     * Rolling telemetry metric windows keyed by "DEVICEID:metric".
     * @type {Map<string, Array<number>>}
     */
    this.rollingWindows = new Map();

    /**
     * Ring buffer of rule execution errors captured during stream/batch evaluation.
     * @type {Array<object>}
     */
    this.executionErrors = [];

    /**
     * Operational statistics counter.
     */
    this.stats = {
      totalEvaluations: 0,
      totalMatches: 0,
      totalNonMatches: 0,
      totalAlertsEmitted: 0,
      totalExecutionErrors: 0,
    };

    // -----------------------------------------------------------------------
    // RxJS Reactive Streams
    // -----------------------------------------------------------------------

    /**
     * Primary RxJS Subject stream receiving all incoming telemetry records.
     * @type {Subject<object>}
     */
    this.telemetry$ = new Subject();

    /**
     * Stream of all individual rule evaluation results (both matched and non-matched).
     * @type {Subject<EvaluationResult>}
     */
    this.evaluations$ = new Subject();

    /**
     * Stream of only matched / triggered evaluation alert events.
     * Derived via RxJS filter operator and shared across multicasting subscribers.
     */
    this.alerts$ = this.evaluations$.pipe(
      filter((res) => Boolean(res && res.matched)),
      share()
    );

    // Initialize the internal reactive pipeline
    this._initPipeline();
  }

  /**
   * Initializes the RxJS reactive subscription pipeline.
   * Telemetry arriving on telemetry$ is evaluated against active saved rules,
   * results are published to evaluations$, and matched alerts are recorded.
   * @private
   */
  _initPipeline() {
    // 1. Process incoming telemetry through RxJS pipeline
    this.telemetry$.subscribe({
      next: (telemetryRecord) => {
        try {
          this._evaluateTelemetryStream(telemetryRecord);
        } catch (err) {
          console.error('[RuleEvaluationService] Error evaluating telemetry in RxJS stream:', err);
        }
      },
      error: (err) => {
        console.error('[RuleEvaluationService] Telemetry stream error:', err);
      },
    });

    // 2. Listen to matched alerts stream and record alerts & emit events
    this.alerts$.subscribe({
      next: (alertResult) => {
        const recorded = this._recordAlert(alertResult);
        this.emit('alert', recorded);
      },
      error: (err) => {
        console.error('[RuleEvaluationService] Alerts stream error:', err);
      },
    });
  }

  /**
   * Evaluates a comparison condition between an actual value and threshold.
   * Supports:
   *  - Greater than: '>', '>='
   *  - Less than: '<', '<='
   *  - Equality: '==', '===', '=', 'eq'
   *  - Inequality: '!=', '!=='
   *
   * @param {number} value - Actual metric value from telemetry
   * @param {string} operator - Comparison operator
   * @param {number} threshold - Rule target threshold
   * @returns {boolean} True if condition is met, false otherwise
   */
  evaluateCondition(value, operator, threshold) {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      return false;
    }
    if (typeof threshold !== 'number' || !Number.isFinite(threshold)) {
      return false;
    }
    if (!operator || typeof operator !== 'string') {
      return false;
    }

    const op = operator.trim();

    switch (op) {
      // Greater than
      case '>':
        return value > threshold;
      case '>=':
        return value >= threshold;

      // Less than
      case '<':
        return value < threshold;
      case '<=':
        return value <= threshold;

      // Equality
      case '==':
      case '===':
      case '=':
      case 'eq':
        return value === threshold;

      // Inequality
      case '!=':
      case '!==':
      case 'ne':
        return value !== threshold;

      default:
        return false;
    }
  }

  /**
   * Extracts a finite numeric metric value from a telemetry record,
   * supporting flat keys, nested metrics, case-insensitive lookup, and numeric strings.
   * @private
   */
  _extractMetricValue(telemetryRecord, metricName) {
    if (!telemetryRecord || !metricName) return undefined;

    let raw = telemetryRecord[metricName];
    if (raw === undefined && telemetryRecord.metrics && typeof telemetryRecord.metrics === 'object') {
      raw = telemetryRecord.metrics[metricName];
    }

    if (raw === undefined) {
      const targetLower = metricName.toLowerCase();
      if (telemetryRecord.metrics && typeof telemetryRecord.metrics === 'object') {
        for (const [k, v] of Object.entries(telemetryRecord.metrics)) {
          if (k.toLowerCase() === targetLower) {
            raw = v;
            break;
          }
        }
      }
    }

    if (typeof raw === 'string' && raw.trim() !== '' && Number.isFinite(Number(raw))) {
      return Number(raw);
    }

    return raw;
  }

  /**
   * Records a metric reading into the rolling window and computes window aggregation
   * when the rule defines a sliding window (type: 'avg' | 'min' | 'max', size > 1).
   * @private
   */
  _computeEvaluatedValue(rule, deviceId, rawValue) {
    const windowCfg = rule.condition?.window;
    const windowType = (windowCfg?.type || 'none').toLowerCase();
    const windowSize = Number(windowCfg?.size) || 1;

    if (!windowCfg || windowType === 'none' || windowSize <= 1) {
      return {
        evaluatedValue: rawValue,
        aggregationType: 'none',
        windowSize: 1,
      };
    }

    const key = `${(deviceId || '').toUpperCase().trim()}:${rule.metric.toLowerCase().trim()}`;
    const samples = this.rollingWindows.get(key) || [];
    samples.push(rawValue);
    if (samples.length > Math.min(windowSize, 100)) {
      samples.shift();
    }
    this.rollingWindows.set(key, samples);

    let evaluatedValue = rawValue;
    if (windowType === 'avg') {
      evaluatedValue = samples.reduce((acc, v) => acc + v, 0) / samples.length;
    } else if (windowType === 'min') {
      evaluatedValue = Math.min(...samples);
    } else if (windowType === 'max') {
      evaluatedValue = Math.max(...samples);
    }

    return {
      evaluatedValue: Number(evaluatedValue.toFixed(4)),
      aggregationType: windowType,
      windowSize: samples.length,
    };
  }

  /**
   * Evaluates a single rule against a telemetry record.
   *
   * @param {object} rule - Saved rule object
   * @param {object} telemetryRecord - Incoming telemetry record
   * @returns {EvaluationResult} Evaluation result
   */
  evaluateRule(rule, telemetryRecord) {
    const evaluatedAt = new Date().toISOString();

    if (!rule || !telemetryRecord) {
      return {
        matched: false,
        triggered: false,
        ruleId: rule?.ruleId || 'UNKNOWN',
        ruleName: rule?.name || 'Unknown Rule',
        deviceId: telemetryRecord?.deviceId || rule?.deviceId || 'UNKNOWN',
        metric: rule?.metric || 'unknown',
        value: NaN,
        operator: rule?.condition?.operator || '==',
        threshold: rule?.condition?.threshold ?? NaN,
        action: null,
        reason: 'Missing rule or telemetry record',
        evaluatedAt,
      };
    }

    const ruleDeviceId = (rule.deviceId || '').trim().toUpperCase();
    const telemetryDeviceId = (telemetryRecord.deviceId || '').trim().toUpperCase();

    // Check device relevance: wildcard '*' matches all devices, otherwise exact ID match
    if (ruleDeviceId !== '*' && ruleDeviceId !== telemetryDeviceId) {
      return {
        matched: false,
        triggered: false,
        ruleId: rule.ruleId,
        ruleName: rule.name,
        deviceId: telemetryRecord.deviceId || rule.deviceId,
        metric: rule.metric,
        value: NaN,
        operator: rule.condition?.operator || '==',
        threshold: rule.condition?.threshold ?? 0,
        action: null,
        reason: `Device mismatch: rule targets "${rule.deviceId}", telemetry from "${telemetryRecord.deviceId}"`,
        evaluatedAt,
      };
    }

    // Extract metric value (checks top-level, nested metrics, case-insensitive keys, numeric strings)
    const metricValue = this._extractMetricValue(telemetryRecord, rule.metric);

    if (metricValue === undefined || metricValue === null || typeof metricValue !== 'number' || !Number.isFinite(metricValue)) {
      return {
        matched: false,
        triggered: false,
        ruleId: rule.ruleId,
        ruleName: rule.name,
        deviceId: telemetryRecord.deviceId || rule.deviceId,
        metric: rule.metric,
        value: metricValue,
        operator: rule.condition?.operator || '==',
        threshold: rule.condition?.threshold ?? 0,
        action: null,
        reason: `Metric "${rule.metric}" is missing or non-numeric in telemetry`,
        evaluatedAt,
      };
    }

    if (!rule.condition || typeof rule.condition !== 'object') {
      return {
        matched: false,
        triggered: false,
        ruleId: rule.ruleId || 'UNKNOWN',
        ruleName: rule.name || 'Unknown Rule',
        deviceId: telemetryRecord.deviceId || rule.deviceId || 'UNKNOWN',
        metric: rule.metric || 'unknown',
        value: NaN,
        operator: '==',
        threshold: NaN,
        action: null,
        error: 'Rule condition is missing or invalid',
        reason: 'Rule condition must be an object with operator and threshold',
        evaluatedAt,
      };
    }

    const operator = typeof rule.condition.operator === 'string' ? rule.condition.operator.trim() : '';
    const threshold = Number(rule.condition.threshold);
    if (!operator || !Number.isFinite(threshold)) {
      return {
        matched: false,
        triggered: false,
        ruleId: rule.ruleId || 'UNKNOWN',
        ruleName: rule.name || 'Unknown Rule',
        deviceId: telemetryRecord.deviceId || rule.deviceId || 'UNKNOWN',
        metric: rule.metric || 'unknown',
        value: NaN,
        operator: operator || '==',
        threshold,
        action: null,
        error: 'Invalid rule condition operator or threshold',
        reason: 'Rule condition must specify valid operator and finite numeric threshold',
        evaluatedAt,
      };
    }

    const { evaluatedValue, aggregationType, windowSize } = this._computeEvaluatedValue(
      rule,
      telemetryDeviceId,
      metricValue
    );

    const matched = this.evaluateCondition(evaluatedValue, operator, threshold);

    const valueDesc =
      aggregationType !== 'none'
        ? `${aggregationType}(${rule.metric})=${evaluatedValue} over ${windowSize} samples`
        : `${rule.metric} (${evaluatedValue})`;

    const reason = matched
      ? `Condition matched: ${valueDesc} ${operator} ${threshold}`
      : `Condition not matched: ${valueDesc} does not satisfy ${operator} ${threshold}`;

    const result = {
      matched,
      triggered: matched,
      ruleId: rule.ruleId,
      ruleName: rule.name,
      deviceId: telemetryRecord.deviceId || rule.deviceId,
      metric: rule.metric,
      value: evaluatedValue,
      rawValue: metricValue,
      aggregationType,
      windowSize,
      operator,
      threshold,
      severity: matched ? rule.action?.severity || 'warning' : null,
      action: matched ? rule.action || null : null,
      reason,
      evaluatedAt,
      telemetryTimestamp: telemetryRecord.timestamp || evaluatedAt,
    };

    return result;
  }

  /**
   * Internal processor for incoming telemetry in the RxJS stream.
   * Retrieves relevant saved rules from ruleService and pushes each result to evaluations$.
   * @private
   * @param {object} telemetryRecord
   */
  _evaluateTelemetryStream(telemetryRecord) {
    if (!telemetryRecord || !telemetryRecord.deviceId) {
      return;
    }

    const targetDeviceId = telemetryRecord.deviceId.trim().toUpperCase();
    const allRules = ruleService.getAll({ status: 'active', enabled: true });

    // Filter relevant rules (exact deviceId or wildcard '*')
    const relevantRules = allRules.filter((r) => {
      const rDev = (r.deviceId || '').trim().toUpperCase();
      return rDev === '*' || rDev === targetDeviceId;
    });

    for (const rule of relevantRules) {
      this.stats.totalEvaluations += 1;
      try {
        const evaluation = this.evaluateRule(rule, telemetryRecord);

        if (evaluation.error) {
          this._recordExecutionError(rule, telemetryRecord, new Error(evaluation.error));
        }

        if (evaluation.matched) {
          this.stats.totalMatches += 1;
          if (rule) {
            rule.lastTriggeredAt = evaluation.evaluatedAt;
          }
        } else {
          this.stats.totalNonMatches += 1;
        }

        // Publish to RxJS evaluations$ Subject
        this.evaluations$.next(evaluation);
      } catch (err) {
        this._recordExecutionError(rule, telemetryRecord, err);
      }
    }
  }

  /**
   * Records a rule execution error without crashing evaluation pipeline.
   * @private
   */
  _recordExecutionError(rule, telemetryRecord, error) {
    const entry = {
      ruleId: rule?.ruleId || 'UNKNOWN',
      deviceId: telemetryRecord?.deviceId || rule?.deviceId || 'UNKNOWN',
      message: error?.message || 'Unexpected rule execution error',
      timestamp: new Date().toISOString(),
    };
    this.executionErrors.unshift(entry);
    if (this.executionErrors.length > 100) {
      this.executionErrors.pop();
    }
    this.stats.totalExecutionErrors += 1;
    this.emit('evaluationError', entry);
    return entry;
  }

  /**
   * Stores a matched alert in the ring buffer and returns the stored entry.
   * @private
   * @param {EvaluationResult} alertResult
   * @returns {EvaluationResult}
   */
  _recordAlert(alertResult) {
    const alertEntry = {
      ...alertResult,
      alertId: alertResult.alertId || `ALERT_${Date.now()}_${this.stats.totalAlertsEmitted + 1}`,
      severity: alertResult.severity || alertResult.action?.severity || 'warning',
      acknowledged: false,
    };
    this.alerts.unshift(alertEntry);
    if (this.alerts.length > this.maxAlerts) {
      this.alerts.pop();
    }
    this.stats.totalAlertsEmitted += 1;
    return alertEntry;
  }

  /**
   * Explicitly generates and records an alert, emitting 'alert' for live subscribers.
   * @param {object} alertInput
   * @returns {object}
   */
  generateAlert(alertInput) {
    const now = new Date().toISOString();
    const severity = (alertInput.severity || 'warning').toString().toLowerCase().trim();
    const actionType = (alertInput.type || 'alert').toString().toLowerCase().trim();
    const deviceId = alertInput.deviceId.toString().toUpperCase().trim();
    const metric = alertInput.metric ? alertInput.metric.toString().trim() : 'manual';
    const message =
      alertInput.message?.trim() ||
      `Alert triggered for ${deviceId}${metric ? ` (${metric})` : ''}`;

    const entry = this._recordAlert({
      matched: true,
      triggered: true,
      ruleId: alertInput.ruleId ? alertInput.ruleId.toString().toUpperCase().trim() : 'MANUAL_ALERT',
      ruleName: alertInput.ruleName || 'Manual Alert',
      deviceId,
      metric,
      value: alertInput.value ?? null,
      operator: alertInput.operator || '==',
      threshold: alertInput.threshold ?? null,
      severity,
      action: {
        type: actionType,
        severity,
        message,
      },
      reason: alertInput.reason || message,
      evaluatedAt: now,
      telemetryTimestamp: alertInput.timestamp || now,
    });

    this.emit('alert', entry);
    return entry;
  }

  /**
   * Returns a single recorded alert by alertId.
   * @param {string} alertId
   * @returns {object|null}
   */
  getAlertById(alertId) {
    if (!alertId) return null;
    return this.alerts.find((a) => a.alertId === alertId) || null;
  }

  /**
   * Marks an alert as acknowledged by alertId.
   * @param {string} alertId
   * @returns {object|null}
   */
  acknowledgeAlert(alertId) {
    const found = this.getAlertById(alertId);
    if (!found) return null;
    found.acknowledged = true;
    found.acknowledgedAt = new Date().toISOString();
    return found;
  }

  /**
   * Ingests a telemetry record into the RxJS reactive rule evaluation pipeline.
   * Can be called directly or wired to TelemetryService.
   *
   * @param {object} telemetryRecord - Validated telemetry record
   * @returns {void}
   */
  processTelemetry(telemetryRecord) {
    if (telemetryRecord) {
      this.telemetry$.next(telemetryRecord);
    }
  }

  /**
   * Direct synchronous evaluation of a telemetry record against all relevant saved rules.
   * Returns an array of evaluation results (both matching and non-matching).
   *
   * @param {object} telemetryRecord
   * @param {Array<object>} [customRules] - Optional override of rules to evaluate against
   * @returns {Array<EvaluationResult>}
   */
  evaluateTelemetry(telemetryRecord, customRules) {
    if (!telemetryRecord || !telemetryRecord.deviceId) {
      return [];
    }

    const targetDeviceId = telemetryRecord.deviceId.trim().toUpperCase();
    const rulesToEvaluate = customRules || ruleService.getAll({ status: 'active', enabled: true });

    const relevantRules = rulesToEvaluate.filter((r) => {
      if (!r || typeof r !== 'object') return true; // Keep invalid entries to isolate error cleanly
      if (r.enabled === false || (r.status && r.status !== 'active')) {
        return false;
      }
      const rDev = (r.deviceId || '').trim().toUpperCase();
      return rDev === '*' || rDev === targetDeviceId;
    });

    const results = [];
    for (const rule of relevantRules) {
      this.stats.totalEvaluations += 1;
      try {
        const evalRes = this.evaluateRule(rule, telemetryRecord);
        if (evalRes.error) {
          this._recordExecutionError(rule, telemetryRecord, new Error(evalRes.error));
        }

        if (evalRes.matched && rule) {
          this.stats.totalMatches += 1;
          rule.lastTriggeredAt = evalRes.evaluatedAt;
          const recorded = this._recordAlert(evalRes);
          this.emit('alert', recorded);
          results.push(recorded);
        } else {
          this.stats.totalNonMatches += 1;
          results.push(evalRes);
        }
      } catch (err) {
        const recordedErr = this._recordExecutionError(rule, telemetryRecord, err);
        results.push({
          matched: false,
          triggered: false,
          ruleId: recordedErr.ruleId,
          deviceId: telemetryRecord.deviceId,
          metric: rule?.metric || 'unknown',
          error: recordedErr.message,
          reason: `Execution failed: ${recordedErr.message}`,
          evaluatedAt: recordedErr.timestamp,
        });
      }
    }

    return results;
  }

  /**
   * Retrieves recorded alert history with optional filters.
   *
   * @param {object} [filter]
   * @param {string} [filter.deviceId]
   * @param {string} [filter.ruleId]
   * @param {string} [filter.severity]
   * @param {boolean|string} [filter.acknowledged]
   * @param {number} [filter.limit=50]
   * @returns {Array<EvaluationResult>}
   */
  getAlerts(filter = {}) {
    let result = [...this.alerts];

    if (filter.deviceId) {
      const dev = filter.deviceId.trim().toUpperCase();
      result = result.filter((a) => a.deviceId.toUpperCase() === dev);
    }

    if (filter.ruleId) {
      const rId = filter.ruleId.trim().toUpperCase();
      result = result.filter((a) => a.ruleId.toUpperCase() === rId);
    }

    if (filter.severity) {
      const sev = filter.severity.trim().toLowerCase();
      result = result.filter((a) => (a.severity || a.action?.severity || '').toLowerCase() === sev);
    }

    if (filter.acknowledged !== undefined && filter.acknowledged !== null && filter.acknowledged !== '') {
      const targetAck =
        typeof filter.acknowledged === 'boolean'
          ? filter.acknowledged
          : filter.acknowledged.toString().toLowerCase() === 'true';
      result = result.filter((a) => Boolean(a.acknowledged) === targetAck);
    }

    const limit = filter.limit ? Math.min(Math.max(1, Number(filter.limit)), 1000) : 50;
    return result.slice(0, limit);
  }

  /**
   * Returns alert counts broken down by acknowledgment status and severity.
   */
  getAlertStats() {
    const bySeverity = { critical: 0, warning: 0, info: 0 };
    let acknowledgedCount = 0;

    for (const alert of this.alerts) {
      const sev = (alert.severity || alert.action?.severity || 'warning').toLowerCase();
      bySeverity[sev] = (bySeverity[sev] || 0) + 1;
      if (alert.acknowledged) acknowledgedCount += 1;
    }

    return {
      totalAlerts: this.alerts.length,
      acknowledgedCount,
      unacknowledgedCount: this.alerts.length - acknowledgedCount,
      bySeverity,
      engine: this.getStats(),
    };
  }

  /**
   * Returns recorded rule execution errors.
   */
  getExecutionErrors() {
    return [...this.executionErrors];
  }

  /**
   * Clears the in-memory alerts ring buffer and resets counters.
   */
  clearAlerts() {
    this.alerts = [];
    this.executionErrors = [];
    this.rollingWindows.clear();
    this.stats = {
      totalEvaluations: 0,
      totalMatches: 0,
      totalNonMatches: 0,
      totalAlertsEmitted: 0,
      totalExecutionErrors: 0,
    };
  }

  /**
   * Alias for clearAlerts to reset service state in tests.
   */
  reset() {
    this.clearAlerts();
  }

  /**
   * Returns engine operational stats.
   */
  getStats() {
    return {
      ...this.stats,
      activeRulesCount: ruleService.getAll({ status: 'active', enabled: true }).length,
      alertsInBuffer: this.alerts.length,
    };
  }
}

/**
 * Singleton instance of RuleEvaluationService.
 */
export const ruleEvaluationService = new RuleEvaluationService();
export default ruleEvaluationService;
