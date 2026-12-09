import { ruleEvaluationService } from '../services/ruleEvaluation.service.js';
import { AppError } from '../utils/AppError.js';

const ALLOWED_SEVERITIES = new Set(['critical', 'warning', 'info']);
const ALLOWED_ACTION_TYPES = new Set(['alert', 'notification', 'webhook']);
const ALERT_ID_REGEX = /^[a-zA-Z0-9_-]{2,80}$/;

function validateAlertIdParamValue(alertId) {
  return typeof alertId === 'string' && ALERT_ID_REGEX.test(alertId.trim());
}

/**
 * Retrieves recorded alerts with optional filtering.
 * GET /api/alerts?deviceId=...&ruleId=...&severity=...&acknowledged=true|false&limit=50
 */
export function getAlerts(req, res, next) {
  try {
    const { deviceId, ruleId, severity, acknowledged, limit } = req.query;

    if (severity && !ALLOWED_SEVERITIES.has(severity.toString().toLowerCase().trim())) {
      return next(
        new AppError('Invalid alert severity filter', 400, [
          {
            field: 'severity',
            message: `severity must be one of: ${Array.from(ALLOWED_SEVERITIES).join(', ')}`,
          },
        ])
      );
    }

    if (acknowledged !== undefined && acknowledged !== '') {
      const normalizedAck = String(acknowledged).toLowerCase().trim();
      if (normalizedAck !== 'true' && normalizedAck !== 'false') {
        return next(
          new AppError('Invalid acknowledged query parameter', 400, [
            { field: 'acknowledged', message: "acknowledged must be 'true' or 'false'" },
          ])
        );
      }
    }

    if (limit !== undefined && limit !== '') {
      const parsedLimit = Number(limit);
      if (!Number.isInteger(parsedLimit) || parsedLimit < 1 || parsedLimit > 1000) {
        return next(
          new AppError('Invalid limit query parameter', 400, [
            { field: 'limit', message: 'limit must be an integer between 1 and 1000' },
          ])
        );
      }
    }

    const alerts = ruleEvaluationService.getAlerts({
      deviceId,
      ruleId,
      severity,
      acknowledged,
      limit,
    });

    return res.status(200).json({
      success: true,
      status: 'ok',
      count: alerts.length,
      data: alerts,
      stats: ruleEvaluationService.getStats(),
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * Returns operational alert statistics (counts by severity & acknowledgment).
 * GET /api/alerts/stats
 */
export function getAlertStats(_req, res, next) {
  try {
    return res.status(200).json({
      success: true,
      status: 'ok',
      data: ruleEvaluationService.getAlertStats(),
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * Retrieves a single alert by its alertId.
 * GET /api/alerts/:alertId
 */
export function getAlertById(req, res, next) {
  try {
    const { alertId } = req.params;
    if (!validateAlertIdParamValue(alertId)) {
      return next(
        new AppError('Invalid alertId parameter', 400, [
          {
            field: 'alertId',
            message:
              'alertId must be 2-80 characters and contain only letters, numbers, hyphens (-), and underscores (_)',
          },
        ])
      );
    }

    const alert = ruleEvaluationService.getAlertById(alertId);

    if (!alert) {
      return next(new AppError(`Alert with ID "${alertId}" not found`, 404));
    }

    return res.status(200).json({
      success: true,
      status: 'ok',
      data: alert,
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * Generates an alert explicitly or by evaluating incoming telemetry against active rules.
 * POST /api/alerts or POST /api/alerts/generate
 */
export function generateAlert(req, res, next) {
  try {
    const body = req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length === 0) {
      return next(
        new AppError('Request body must be a non-empty JSON object', 400, [
          { field: 'body', message: 'Provide alert details or telemetry data for evaluation' },
        ])
      );
    }

    // Mode 1: Evaluate telemetry reading against active/custom rules to generate alerts
    if (body.telemetry || body.evaluate === true) {
      const telemetryData = body.telemetry || body;
      if (
        !telemetryData ||
        typeof telemetryData !== 'object' ||
        typeof telemetryData.deviceId !== 'string' ||
        telemetryData.deviceId.trim() === ''
      ) {
        return next(
          new AppError('Telemetry object with deviceId is required', 400, [
            { field: 'deviceId', message: 'deviceId is required for rule-based alert generation' },
          ])
        );
      }

      if (body.rules !== undefined && !Array.isArray(body.rules)) {
        return next(
          new AppError('rules must be an array', 400, [
            { field: 'rules', message: 'rules must be an array of rule objects' },
          ])
        );
      }

      const results = ruleEvaluationService.evaluateTelemetry(telemetryData, body.rules);
      const matched = results.filter((r) => r.matched);
      const statusCode = matched.length > 0 ? 201 : 200;

      return res.status(statusCode).json({
        success: true,
        status: matched.length > 0 ? 'success' : 'ok',
        message:
          matched.length > 0
            ? `${matched.length} alert(s) generated from rule evaluation`
            : 'Telemetry evaluated; no rule conditions breached',
        alertsGenerated: matched.length,
        totalRulesEvaluated: results.length,
        data: matched,
      });
    }

    // Mode 2: Direct / manual alert generation with full field validation
    const errors = [];
    if (typeof body.deviceId !== 'string' || body.deviceId.trim().length < 2) {
      errors.push({
        field: 'deviceId',
        message: 'deviceId is required and must be at least 2 characters',
      });
    }

    if (body.severity !== undefined) {
      if (
        typeof body.severity !== 'string' ||
        !ALLOWED_SEVERITIES.has(body.severity.toLowerCase().trim())
      ) {
        errors.push({
          field: 'severity',
          message: `severity must be one of: ${Array.from(ALLOWED_SEVERITIES).join(', ')}`,
        });
      }
    }

    if (body.type !== undefined) {
      if (
        typeof body.type !== 'string' ||
        !ALLOWED_ACTION_TYPES.has(body.type.toLowerCase().trim())
      ) {
        errors.push({
          field: 'type',
          message: `type must be one of: ${Array.from(ALLOWED_ACTION_TYPES).join(', ')}`,
        });
      }
    }

    if (body.value !== undefined && body.value !== null) {
      if (typeof body.value !== 'number' || !Number.isFinite(body.value)) {
        errors.push({ field: 'value', message: 'value must be a finite number' });
      }
    }

    if (body.message !== undefined && typeof body.message !== 'string') {
      errors.push({ field: 'message', message: 'message must be a string' });
    }

    if (errors.length > 0) {
      return next(new AppError('Validation failed for alert generation', 400, errors));
    }

    const createdAlert = ruleEvaluationService.generateAlert(body);

    return res.status(201).json({
      success: true,
      status: 'success',
      message: 'Alert generated successfully',
      data: createdAlert,
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * Acknowledges an existing alert by alertId.
 * PATCH /api/alerts/:alertId/acknowledge or POST /api/alerts/:alertId/acknowledge
 */
export function acknowledgeAlert(req, res, next) {
  try {
    const { alertId } = req.params;
    if (!validateAlertIdParamValue(alertId)) {
      return next(
        new AppError('Invalid alertId parameter', 400, [
          {
            field: 'alertId',
            message:
              'alertId must be 2-80 characters and contain only letters, numbers, hyphens (-), and underscores (_)',
          },
        ])
      );
    }

    const updated = ruleEvaluationService.acknowledgeAlert(alertId);

    if (!updated) {
      return next(new AppError(`Alert with ID "${alertId}" not found`, 404));
    }

    return res.status(200).json({
      success: true,
      status: 'success',
      message: `Alert "${alertId}" acknowledged`,
      data: updated,
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * Clears alerts from the in-memory ring buffer.
 * DELETE /api/alerts
 */
export function clearAlerts(_req, res, next) {
  try {
    ruleEvaluationService.clearAlerts();
    return res.status(200).json({
      success: true,
      status: 'success',
      message: 'Alerts cleared successfully',
    });
  } catch (err) {
    return next(err);
  }
}
