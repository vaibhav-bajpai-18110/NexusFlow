import { AppError } from '../utils/AppError.js';

const ALLOWED_OPERATORS = new Set(['>', '>=', '<', '<=', '==', '!=']);
const OPERATOR_ALIASES = {
  '>': '>',
  gt: '>',
  greater_than: '>',
  '>=': '>=',
  gte: '>=',
  greater_than_or_equal: '>=',
  '<': '<',
  lt: '<',
  less_than: '<',
  '<=': '<=',
  lte: '<=',
  less_than_or_equal: '<=',
  '==': '==',
  '===': '==',
  '=': '==',
  eq: '==',
  equal_to: '==',
  '!=': '!=',
  '!==': '!=',
  ne: '!=',
  not_equal_to: '!=',
};

function normalizeOperator(raw) {
  if (typeof raw !== 'string') return raw;
  const trimmed = raw.trim();
  return OPERATOR_ALIASES[trimmed.toLowerCase()] ?? trimmed;
}
const ALLOWED_SEVERITIES = new Set(['critical', 'warning', 'info']);
const ALLOWED_ACTION_TYPES = new Set(['alert', 'notification', 'webhook']);
const ALLOWED_STATUSES = new Set(['active', 'disabled']);
const ALLOWED_WINDOW_TYPES = new Set(['none', 'avg', 'min', 'max']);

function isPlainObject(val) {
  return val !== null && typeof val === 'object' && !Array.isArray(val);
}

/**
 * Validates and normalizes a rule condition object (`operator`, `threshold`, `window`).
 * @param {object} condition
 * @param {Array<{field: string, message: string}>} errors
 * @param {object} [options]
 * @param {boolean} [options.requireFields=true]
 * @param {string} [options.prefix='condition']
 */
export function validateRuleCondition(condition, errors, options = {}) {
  const { requireFields = true, prefix = 'condition' } = options;

  if (!isPlainObject(condition)) {
    errors.push({ field: prefix, message: `${prefix} must be a JSON object` });
    return;
  }

  if (condition.operator !== undefined) {
    if (typeof condition.operator === 'string') {
      condition.operator = normalizeOperator(condition.operator);
    }
    if (
      typeof condition.operator !== 'string' ||
      !ALLOWED_OPERATORS.has(condition.operator.trim())
    ) {
      errors.push({
        field: `${prefix}.operator`,
        message: `condition.operator must be one of: ${Array.from(ALLOWED_OPERATORS).join(', ')}`,
      });
    }
  } else if (requireFields) {
    errors.push({ field: `${prefix}.operator`, message: 'condition.operator is required' });
  }

  if (condition.threshold !== undefined) {
    const threshold = condition.threshold;
    if (
      threshold === null ||
      (typeof threshold !== 'number' && typeof threshold !== 'string') ||
      (typeof threshold === 'string' && threshold.trim() === '')
    ) {
      errors.push({
        field: `${prefix}.threshold`,
        message: requireFields
          ? 'condition.threshold is required'
          : 'condition.threshold must be a finite number',
      });
    } else if (!Number.isFinite(Number(threshold))) {
      errors.push({
        field: `${prefix}.threshold`,
        message: 'condition.threshold must be a finite number',
      });
    }
  } else if (requireFields) {
    errors.push({ field: `${prefix}.threshold`, message: 'condition.threshold is required' });
  }

  if (condition.window !== undefined && condition.window !== null) {
    if (!isPlainObject(condition.window)) {
      errors.push({ field: `${prefix}.window`, message: 'condition.window must be a JSON object' });
    } else {
      if (condition.window.type !== undefined) {
        if (
          typeof condition.window.type !== 'string' ||
          !ALLOWED_WINDOW_TYPES.has(condition.window.type.toLowerCase().trim())
        ) {
          errors.push({
            field: `${prefix}.window.type`,
            message: `condition.window.type must be one of: ${Array.from(ALLOWED_WINDOW_TYPES).join(', ')}`,
          });
        }
      }
      if (condition.window.size !== undefined) {
        const sizeNum = Number(condition.window.size);
        if (!Number.isInteger(sizeNum) || sizeNum < 1 || sizeNum > 100) {
          errors.push({
            field: `${prefix}.window.size`,
            message: 'condition.window.size must be an integer between 1 and 100',
          });
        }
      }
    }
  }
}

/**
 * Validates request payload for creating a new rule.
 */
export function validateCreateRule(req, _res, next) {
  const body = req.body;
  const errors = [];

  if (!body || !isPlainObject(body)) {
    return next(
      new AppError('Request body must be a valid JSON object', 400, [
        { field: 'body', message: 'Request body must be a valid JSON object' },
      ])
    );
  }

  // 1. name validation
  if (!body.name) {
    errors.push({ field: 'name', message: 'name is required' });
  } else if (typeof body.name !== 'string') {
    errors.push({ field: 'name', message: 'name must be a string' });
  } else {
    const trimmed = body.name.trim();
    if (trimmed.length < 2 || trimmed.length > 100) {
      errors.push({ field: 'name', message: 'name must be between 2 and 100 characters long' });
    }
  }

  // 2. deviceId validation
  const rawDeviceId = body.deviceId ?? body.device_id;
  if (!rawDeviceId) {
    errors.push({ field: 'deviceId', message: 'deviceId is required' });
  } else if (typeof rawDeviceId !== 'string') {
    errors.push({ field: 'deviceId', message: 'deviceId must be a string' });
  } else if (rawDeviceId.trim().length === 0) {
    errors.push({ field: 'deviceId', message: 'deviceId cannot be empty' });
  } else if (rawDeviceId.trim().length > 50) {
    errors.push({ field: 'deviceId', message: 'deviceId cannot exceed 50 characters' });
  }

  // 3. metric validation
  if (!body.metric) {
    errors.push({ field: 'metric', message: 'metric is required' });
  } else if (typeof body.metric !== 'string') {
    errors.push({ field: 'metric', message: 'metric must be a string' });
  } else {
    const trimmedMetric = body.metric.trim();
    if (trimmedMetric.length < 1 || trimmedMetric.length > 50) {
      errors.push({ field: 'metric', message: 'metric must be between 1 and 50 characters long' });
    }
  }

  // Support flat frontend RuleManagement payload: { condition: 'greater_than', threshold } or { operator, threshold }
  if (typeof body.condition === 'string' || (body.condition === undefined && body.operator !== undefined)) {
    const rawOp = typeof body.condition === 'string' ? body.condition : body.operator;
    body.condition = {
      operator: normalizeOperator(rawOp),
      threshold: body.threshold,
    };
  } else if (isPlainObject(body.condition) && typeof body.condition.operator === 'string') {
    body.condition.operator = normalizeOperator(body.condition.operator);
  }

  // 4. condition validation
  if (!body.condition) {
    errors.push({ field: 'condition', message: 'condition object is required' });
  } else {
    validateRuleCondition(body.condition, errors, { requireFields: true });
  }

  // 5. action validation (optional)
  if (body.action !== undefined && body.action !== null) {
    if (!isPlainObject(body.action)) {
      errors.push({ field: 'action', message: 'action must be a JSON object' });
    } else {
      if (body.action.severity !== undefined) {
        if (
          typeof body.action.severity !== 'string' ||
          !ALLOWED_SEVERITIES.has(body.action.severity.toLowerCase().trim())
        ) {
          errors.push({
            field: 'action.severity',
            message: `action.severity must be one of: ${Array.from(ALLOWED_SEVERITIES).join(', ')}`,
          });
        }
      }
      if (body.action.type !== undefined) {
        if (
          typeof body.action.type !== 'string' ||
          !ALLOWED_ACTION_TYPES.has(body.action.type.toLowerCase().trim())
        ) {
          errors.push({
            field: 'action.type',
            message: `action.type must be one of: ${Array.from(ALLOWED_ACTION_TYPES).join(', ')}`,
          });
        }
      }
      if (body.action.message !== undefined && typeof body.action.message !== 'string') {
        errors.push({ field: 'action.message', message: 'action.message must be a string' });
      }
    }
  }

  // 6. status & enabled validation (optional)
  if (body.status !== undefined && body.status !== null) {
    if (typeof body.status !== 'string' || !ALLOWED_STATUSES.has(body.status.toLowerCase().trim())) {
      errors.push({
        field: 'status',
        message: `status must be one of: ${Array.from(ALLOWED_STATUSES).join(', ')}`,
      });
    }
  }

  if (body.enabled !== undefined && typeof body.enabled !== 'boolean') {
    errors.push({ field: 'enabled', message: 'enabled must be a boolean' });
  }

  if (errors.length > 0) {
    return next(new AppError('Validation failed for rule creation', 400, errors));
  }

  return next();
}

/**
 * Validates request payload for updating an existing rule.
 */
export function validateUpdateRule(req, _res, next) {
  const body = req.body;
  const errors = [];

  if (!body || !isPlainObject(body)) {
    return next(
      new AppError('Request body must be a valid JSON object', 400, [
        { field: 'body', message: 'Request body must be a valid JSON object' },
      ])
    );
  }

  if (Object.keys(body).length === 0) {
    return next(
      new AppError('Update payload cannot be empty', 400, [
        { field: 'body', message: 'Provide at least one field to update' },
      ])
    );
  }

  // Disallow mutating ruleId
  if (body.ruleId !== undefined || body.id !== undefined) {
    const attemptedId = (body.ruleId ?? body.id)?.toString().toUpperCase().trim();
    const routeId = req.params.id?.toString().toUpperCase().trim();
    if (attemptedId !== routeId) {
      errors.push({
        field: 'ruleId',
        message: 'ruleId is immutable and cannot be modified',
      });
    }
  }

  if (body.name !== undefined) {
    if (typeof body.name !== 'string' || body.name.trim().length < 2 || body.name.trim().length > 100) {
      errors.push({ field: 'name', message: 'name must be a string between 2 and 100 characters' });
    }
  }

  if (body.description !== undefined && body.description !== null) {
    if (typeof body.description !== 'string' || body.description.trim().length > 500) {
      errors.push({ field: 'description', message: 'description must be a string up to 500 characters' });
    }
  }

  if (body.deviceId !== undefined) {
    if (typeof body.deviceId !== 'string' || body.deviceId.trim().length === 0 || body.deviceId.trim().length > 50) {
      errors.push({ field: 'deviceId', message: 'deviceId must be a non-empty string up to 50 characters' });
    }
  }

  if (body.metric !== undefined) {
    if (typeof body.metric !== 'string' || body.metric.trim().length < 1 || body.metric.trim().length > 50) {
      errors.push({ field: 'metric', message: 'metric must be a string between 1 and 50 characters' });
    }
  }

  if (body.condition !== undefined) {
    if (typeof body.condition === 'string') {
      body.condition = {
        operator: normalizeOperator(body.condition),
        ...(body.threshold !== undefined ? { threshold: body.threshold } : {}),
      };
    }

    validateRuleCondition(body.condition, errors, { requireFields: false });
  }

  if (body.action !== undefined) {
    if (!isPlainObject(body.action)) {
      errors.push({ field: 'action', message: 'action must be a JSON object' });
    } else {
      if (body.action.severity !== undefined) {
        if (
          typeof body.action.severity !== 'string' ||
          !ALLOWED_SEVERITIES.has(body.action.severity.toLowerCase().trim())
        ) {
          errors.push({
            field: 'action.severity',
            message: `action.severity must be one of: ${Array.from(ALLOWED_SEVERITIES).join(', ')}`,
          });
        }
      }
      if (body.action.type !== undefined) {
        if (
          typeof body.action.type !== 'string' ||
          !ALLOWED_ACTION_TYPES.has(body.action.type.toLowerCase().trim())
        ) {
          errors.push({
            field: 'action.type',
            message: `action.type must be one of: ${Array.from(ALLOWED_ACTION_TYPES).join(', ')}`,
          });
        }
      }
      if (body.action.message !== undefined && typeof body.action.message !== 'string') {
        errors.push({ field: 'action.message', message: 'action.message must be a string' });
      }
    }
  }

  if (body.status !== undefined) {
    if (
      typeof body.status !== 'string' ||
      !ALLOWED_STATUSES.has(body.status.toLowerCase().trim())
    ) {
      errors.push({
        field: 'status',
        message: `status must be one of: ${Array.from(ALLOWED_STATUSES).join(', ')}`,
      });
    }
  }

  if (body.enabled !== undefined && typeof body.enabled !== 'boolean') {
    errors.push({ field: 'enabled', message: 'enabled must be a boolean' });
  }

  if (errors.length > 0) {
    return next(new AppError('Validation failed for rule update', 400, errors));
  }

  return next();
}

const RULE_ID_REGEX = /^[a-zA-Z0-9_-]{2,50}$/;

/**
 * Validates route parameter :id for rule endpoints.
 */
export function validateRuleIdParam(req, _res, next) {
  const rawId = req.params.id;
  if (!rawId || typeof rawId !== 'string') {
    return next(
      new AppError('Rule ID parameter is required', 400, [
        { field: 'id', message: 'Rule ID parameter must be a non-empty string' },
      ])
    );
  }

  const trimmed = rawId.trim();
  if (!RULE_ID_REGEX.test(trimmed)) {
    return next(
      new AppError('Rule ID parameter is invalid', 400, [
        {
          field: 'id',
          message:
            'Rule ID must be 2-50 characters and contain only letters, numbers, hyphens (-), and underscores (_)',
        },
      ])
    );
  }

  return next();
}

/**
 * Validates optional query filters on GET /api/rules.
 */
export function validateRuleQuery(req, _res, next) {
  const { status, severity, enabled, deviceId } = req.query;
  const errors = [];

  if (status !== undefined && status !== '') {
    if (
      typeof status !== 'string' ||
      !ALLOWED_STATUSES.has(status.toLowerCase().trim())
    ) {
      errors.push({
        field: 'status',
        message: `status must be one of: ${Array.from(ALLOWED_STATUSES).join(', ')}`,
      });
    }
  }

  if (severity !== undefined && severity !== '') {
    if (
      typeof severity !== 'string' ||
      !ALLOWED_SEVERITIES.has(severity.toLowerCase().trim())
    ) {
      errors.push({
        field: 'severity',
        message: `severity must be one of: ${Array.from(ALLOWED_SEVERITIES).join(', ')}`,
      });
    }
  }

  if (enabled !== undefined && enabled !== '') {
    const normalizedEnabled = String(enabled).toLowerCase().trim();
    if (normalizedEnabled !== 'true' && normalizedEnabled !== 'false') {
      errors.push({
        field: 'enabled',
        message: "enabled must be 'true' or 'false'",
      });
    }
  }

  if (deviceId !== undefined && deviceId !== '') {
    if (
      typeof deviceId !== 'string' ||
      (deviceId.trim() !== '*' && !/^[a-zA-Z0-9_-]{2,50}$/.test(deviceId.trim()))
    ) {
      errors.push({
        field: 'deviceId',
        message:
          "deviceId must be '*' or 2-50 alphanumeric characters, hyphens (-), or underscores (_)",
      });
    }
  }

  if (errors.length > 0) {
    return next(new AppError('Invalid query parameters for rule listing', 400, errors));
  }

  return next();
}
