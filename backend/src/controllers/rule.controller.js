import { validateRuleCondition } from '../middleware/validateRule.js';
import { getAlerts } from './alert.controller.js';
import {
  deleteRuleFromDB,
  getRuleByIdFromDB,
  getRulesFromDB,
  saveRuleToDB,
  updateRuleInDB,
} from '../services/persistence.service.js';
import { ruleService } from '../services/rule.service.js';
import { ruleEvaluationService } from '../services/ruleEvaluation.service.js';
import { AppError } from '../utils/AppError.js';

/**
 * Create a new rule.
 * POST /api/rules
 */
export async function createRule(req, res, next) {
  try {
    const rule = await saveRuleToDB(req.body);
    return res.status(201).json({
      success: true,
      status: 'success',
      message: 'Rule created successfully',
      data: rule,
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * Retrieve all rules with optional filtering.
 * GET /api/rules
 * Query: ?deviceId=...&status=active|disabled&metric=...&severity=...&enabled=true
 */
export async function getRules(req, res, next) {
  try {
    const { deviceId, status, metric, severity, enabled, search, q } = req.query;
    const rules = await getRulesFromDB({
      deviceId,
      status,
      metric,
      severity,
      enabled,
      search: search || q,
    });

    return res.status(200).json({
      success: true,
      status: 'ok',
      count: rules.length,
      data: rules,
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * Retrieve single rule by ID.
 * GET /api/rules/:id
 */
export async function getRule(req, res, next) {
  try {
    const { id } = req.params;
    const rule = await getRuleByIdFromDB(id);

    if (!rule) {
      return next(new AppError(`Rule with ID "${id}" not found`, 404));
    }

    return res.status(200).json({
      success: true,
      status: 'ok',
      data: rule,
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * Update an existing rule.
 * PUT /api/rules/:id or PATCH /api/rules/:id
 */
export async function updateRule(req, res, next) {
  try {
    const { id } = req.params;
    const updated = await updateRuleInDB(id, req.body);

    if (!updated) {
      return next(new AppError(`Rule with ID "${id}" not found`, 404));
    }

    return res.status(200).json({
      success: true,
      status: 'success',
      message: 'Rule updated successfully',
      data: updated,
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * Delete a rule.
 * DELETE /api/rules/:id
 */
export async function deleteRule(req, res, next) {
  try {
    const { id } = req.params;
    const deleted = await deleteRuleFromDB(id);

    if (!deleted) {
      return next(new AppError(`Rule with ID "${id}" not found`, 404));
    }

    return res.status(200).json({
      success: true,
      status: 'success',
      message: `Rule "${id}" deleted successfully`,
      data: deleted,
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * Test / Dry-run a rule evaluation against telemetry sample data.
 * POST /api/rules/test or POST /api/rules/:id/test
 */
export async function testRule(req, res, next) {
  try {
    const { id } = req.params;
    let rule;

    if (id) {
      rule = await getRuleByIdFromDB(id);
      if (!rule) {
        return next(new AppError(`Rule with ID "${id}" not found`, 404));
      }
    } else if (req.body?.rule && typeof req.body.rule === 'object') {
      rule = req.body.rule;
      if (!rule.metric || !rule.condition || typeof rule.condition !== 'object') {
        return next(
          new AppError('Inline rule must include metric and condition object', 400, [
            { field: 'rule', message: 'Provide valid rule.metric and rule.condition' },
          ])
        );
      }
      const condErrors = [];
      validateRuleCondition(rule.condition, condErrors, { requireFields: true });
      if (condErrors.length > 0) {
        return next(new AppError('Invalid rule condition for testing', 400, condErrors));
      }
    } else {
    return next(
      new AppError('Rule definition or rule ID is required for testing', 400, [
        { field: 'rule', message: 'Provide rule object or pass rule ID in path' },
      ])
    );
  }

  const telemetryData = req.body?.telemetry ?? req.body?.data ?? req.body;
  if (!telemetryData || typeof telemetryData !== 'object' || Array.isArray(telemetryData)) {
    return next(
      new AppError('Telemetry sample object is required for rule testing', 400, [
        { field: 'telemetry', message: 'Provide a valid telemetry JSON object' },
      ])
    );
  }
  const result = ruleService.evaluateRule(rule, telemetryData);

  return res.status(200).json({
    success: true,
    status: 'ok',
    message: result.triggered
      ? `Condition met: rule action "${result.action?.type}" triggered`
      : 'Condition not met',
    data: result,
  });
  } catch (err) {
    return next(err);
  }
}

/**
 * Retrieve recent alerts emitted by the rule evaluation engine.
 * Delegates to getAlerts for consistent query validation and error handling.
 * GET /api/rules/alerts
 */
export function getRuleAlerts(req, res, next) {
  return getAlerts(req, res, next);
}

/**
 * Evaluates telemetry payload against saved rules or provided rules.
 * POST /api/rules/evaluate
 */
export function evaluateTelemetryRules(req, res, next) {
  try {
    const telemetryData = req.body?.telemetry || req.body?.data || req.body;
    if (
      !telemetryData ||
      typeof telemetryData !== 'object' ||
      typeof telemetryData.deviceId !== 'string' ||
      telemetryData.deviceId.trim() === ''
    ) {
      return next(
        new AppError('Telemetry object with deviceId is required for evaluation', 400, [
          { field: 'deviceId', message: 'telemetry payload must contain a valid deviceId' },
        ])
      );
    }

    if (req.body.rules !== undefined) {
      if (!Array.isArray(req.body.rules)) {
        return next(
          new AppError('rules must be an array of rule objects', 400, [
            { field: 'rules', message: 'rules must be an array' },
          ])
        );
      }

      const ruleValidationErrors = [];
      for (let i = 0; i < req.body.rules.length; i++) {
        const candidate = req.body.rules[i];
        if (!candidate || typeof candidate !== 'object') {
          ruleValidationErrors.push({
            field: `rules[${i}]`,
            message: 'Rule item must be a JSON object',
          });
        } else if (candidate.condition) {
          validateRuleCondition(candidate.condition, ruleValidationErrors, {
            requireFields: true,
            prefix: `rules[${i}].condition`,
          });
        } else {
          ruleValidationErrors.push({
            field: `rules[${i}].condition`,
            message: 'condition object is required',
          });
        }
      }

      if (ruleValidationErrors.length > 0) {
        return next(
          new AppError('Validation failed for rules provided in evaluation request', 400, ruleValidationErrors)
        );
      }
    }

    const results = ruleEvaluationService.evaluateTelemetry(
      telemetryData,
      req.body.rules
    );

    const matched = results.filter((r) => r.matched);
    const unmatched = results.filter((r) => !r.matched);
    const errors = results.filter((r) => Boolean(r.error));

    return res.status(200).json({
      success: true,
      status: 'ok',
      totalRulesEvaluated: results.length,
      matchedCount: matched.length,
      unmatchedCount: unmatched.length,
      errorCount: errors.length,
      data: {
        matched,
        unmatched,
        errors,
        all: results,
      },
    });
  } catch (err) {
    return next(err);
  }
}
