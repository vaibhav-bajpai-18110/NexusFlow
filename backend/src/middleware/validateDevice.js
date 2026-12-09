import { AppError } from '../utils/AppError.js';

const ALLOWED_STATUSES = new Set(['online', 'offline', 'maintenance']);
const DEVICE_ID_REGEX = /^[a-zA-Z0-9_-]{2,50}$/;

function isPlainObject(val) {
  return val !== null && typeof val === 'object' && !Array.isArray(val);
}

function validateDeviceNameField(name, errors) {
  if (typeof name !== 'string') {
    errors.push({ field: 'name', message: 'name must be a string' });
  } else if (name.trim().length === 0) {
    errors.push({ field: 'name', message: 'name cannot be empty' });
  } else if (name.trim().length < 2) {
    errors.push({ field: 'name', message: 'name must be at least 2 characters long' });
  } else if (name.trim().length > 100) {
    errors.push({ field: 'name', message: 'name cannot exceed 100 characters' });
  }
}

function validateDeviceLocationField(location, errors) {
  if (typeof location === 'string') {
    if (location.trim().length > 150) {
      errors.push({ field: 'location', message: 'location cannot exceed 150 characters' });
    }
    return;
  }

  if (isPlainObject(location)) {
    if (location.latitude !== undefined) {
      if (typeof location.latitude !== 'number' || location.latitude < -90 || location.latitude > 90) {
        errors.push({
          field: 'location.latitude',
          message: 'location.latitude must be a number between -90 and 90',
        });
      }
    }
    if (location.longitude !== undefined) {
      if (typeof location.longitude !== 'number' || location.longitude < -180 || location.longitude > 180) {
        errors.push({
          field: 'location.longitude',
          message: 'location.longitude must be a number between -180 and 180',
        });
      }
    }
    if (location.label !== undefined) {
      if (typeof location.label !== 'string' || location.label.trim().length > 150) {
        errors.push({
          field: 'location.label',
          message: 'location.label must be a string up to 150 characters',
        });
      }
    }
    return;
  }

  errors.push({ field: 'location', message: 'location must be a string or a valid location object' });
}

/**
 * Validates request payload for registering a new device.
 */
export function validateCreateDevice(req, _res, next) {
  const body = req.body;
  const errors = [];

  if (!body || !isPlainObject(body)) {
    return next(
      new AppError('Request body must be a valid JSON object', 400, [
        { field: 'body', message: 'Request body must be a valid JSON object' },
      ])
    );
  }

  // 1. deviceId validation (supports deviceId, device_id, or id)
  const rawDeviceId = body.deviceId ?? body.device_id ?? body.id;
  if (rawDeviceId === undefined || rawDeviceId === null) {
    errors.push({ field: 'deviceId', message: 'deviceId is required' });
  } else if (typeof rawDeviceId !== 'string') {
    errors.push({ field: 'deviceId', message: 'deviceId must be a string' });
  } else {
    const trimmed = rawDeviceId.trim();
    if (trimmed.length === 0) {
      errors.push({ field: 'deviceId', message: 'deviceId cannot be empty' });
    } else if (trimmed.length < 2 || trimmed.length > 50) {
      errors.push({
        field: 'deviceId',
        message: 'deviceId must be between 2 and 50 characters long',
      });
    } else if (!DEVICE_ID_REGEX.test(trimmed)) {
      errors.push({
        field: 'deviceId',
        message: 'deviceId can only contain letters, numbers, hyphens (-), and underscores (_)',
      });
    } else {
      req.body.deviceId = trimmed.toUpperCase();
    }
  }

  // 2. name validation
  if (body.name !== undefined && body.name !== null) {
    validateDeviceNameField(body.name, errors);
  }

  // 3. status validation
  if (body.status !== undefined && body.status !== null) {
    if (typeof body.status !== 'string' || !ALLOWED_STATUSES.has(body.status.toLowerCase().trim())) {
      errors.push({
        field: 'status',
        message: `status must be one of: ${Array.from(ALLOWED_STATUSES).join(', ')}`,
      });
    }
  }

  // 4. type validation
  if (body.type !== undefined && body.type !== null) {
    if (typeof body.type !== 'string') {
      errors.push({ field: 'type', message: 'type must be a string' });
    } else if (body.type.trim().length > 50) {
      errors.push({ field: 'type', message: 'type cannot exceed 50 characters' });
    }
  }

  // 5. unit validation
  if (body.unit !== undefined && body.unit !== null) {
    if (typeof body.unit !== 'string') {
      errors.push({ field: 'unit', message: 'unit must be a string' });
    } else if (body.unit.trim().length > 20) {
      errors.push({ field: 'unit', message: 'unit cannot exceed 20 characters' });
    }
  }

  // 6. location validation (string or structured coordinates object)
  if (body.location !== undefined && body.location !== null) {
    validateDeviceLocationField(body.location, errors);
  }

  // 7. description validation
  if (body.description !== undefined && body.description !== null) {
    if (typeof body.description !== 'string') {
      errors.push({ field: 'description', message: 'description must be a string' });
    } else if (body.description.trim().length > 500) {
      errors.push({ field: 'description', message: 'description cannot exceed 500 characters' });
    }
  }

  // 8. metadata validation
  if (body.metadata !== undefined && body.metadata !== null) {
    if (!isPlainObject(body.metadata)) {
      errors.push({ field: 'metadata', message: 'metadata must be a JSON object' });
    }
  }

  // 9. lastValue validation
  if (body.lastValue !== undefined && body.lastValue !== null) {
    if (typeof body.lastValue !== 'number' || !Number.isFinite(body.lastValue)) {
      errors.push({ field: 'lastValue', message: 'lastValue must be a finite number or null' });
    }
  }

  if (errors.length > 0) {
    return next(new AppError('Validation failed for device registration', 400, errors));
  }

  return next();
}

/**
 * Validates request payload for updating an existing device.
 */
export function validateUpdateDevice(req, _res, next) {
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

  // Disallow mutating deviceId
  if (body.deviceId !== undefined || body.device_id !== undefined || body.id !== undefined) {
    const attemptedId = (body.deviceId ?? body.device_id ?? body.id)?.toString().toUpperCase().trim();
    const routeId = req.params.id?.toString().toUpperCase().trim();
    if (attemptedId !== routeId) {
      errors.push({
        field: 'deviceId',
        message: 'deviceId is immutable and cannot be modified',
      });
    }
  }

  if (body.name !== undefined) {
    validateDeviceNameField(body.name, errors);
  }

  if (body.status !== undefined) {
    if (typeof body.status !== 'string' || !ALLOWED_STATUSES.has(body.status.toLowerCase().trim())) {
      errors.push({
        field: 'status',
        message: `status must be one of: ${Array.from(ALLOWED_STATUSES).join(', ')}`,
      });
    }
  }

  if (body.type !== undefined) {
    if (typeof body.type !== 'string') {
      errors.push({ field: 'type', message: 'type must be a string' });
    } else if (body.type.trim().length > 50) {
      errors.push({ field: 'type', message: 'type cannot exceed 50 characters' });
    }
  }

  if (body.unit !== undefined) {
    if (typeof body.unit !== 'string') {
      errors.push({ field: 'unit', message: 'unit must be a string' });
    } else if (body.unit.trim().length > 20) {
      errors.push({ field: 'unit', message: 'unit cannot exceed 20 characters' });
    }
  }

  if (body.location !== undefined && body.location !== null) {
    validateDeviceLocationField(body.location, errors);
  }

  if (body.description !== undefined) {
    if (typeof body.description !== 'string') {
      errors.push({ field: 'description', message: 'description must be a string' });
    } else if (body.description.trim().length > 500) {
      errors.push({ field: 'description', message: 'description cannot exceed 500 characters' });
    }
  }

  if (body.metadata !== undefined && body.metadata !== null) {
    if (!isPlainObject(body.metadata)) {
      errors.push({ field: 'metadata', message: 'metadata must be a JSON object' });
    }
  }

  if (body.lastValue !== undefined && body.lastValue !== null) {
    if (typeof body.lastValue !== 'number' || !Number.isFinite(body.lastValue)) {
      errors.push({ field: 'lastValue', message: 'lastValue must be a finite number or null' });
    }
  }

  if (errors.length > 0) {
    return next(new AppError('Validation failed for device update', 400, errors));
  }

  return next();
}

/**
 * Validates route parameter :id / :deviceId.
 * Ensures format complies with standard device ID pattern (2-50 alphanumeric, - or _).
 */
export function validateDeviceIdParam(req, _res, next) {
  const rawId = req.params.id || req.params.deviceId;
  if (!rawId || typeof rawId !== 'string') {
    return next(
      new AppError('Device ID parameter is required', 400, [
        { field: 'deviceId', message: 'Device ID parameter must be a non-empty string' },
      ])
    );
  }

  const trimmed = rawId.trim();
  if (trimmed.length < 2 || trimmed.length > 50) {
    return next(
      new AppError('Device ID must be between 2 and 50 characters long', 400, [
        { field: 'deviceId', message: 'Device ID must be between 2 and 50 characters long' },
      ])
    );
  }

  if (!DEVICE_ID_REGEX.test(trimmed)) {
    return next(
      new AppError('Device ID contains invalid characters', 400, [
        {
          field: 'deviceId',
          message: 'Device ID can only contain letters, numbers, hyphens (-), and underscores (_)',
        },
      ])
    );
  }

  return next();
}

const ALLOWED_QUERY_STATUSES = new Set(['online', 'offline', 'maintenance', 'unknown']);

/**
 * Validates optional query filters on GET /api/devices.
 */
export function validateDeviceQuery(req, _res, next) {
  const { status, type, search, q } = req.query;
  const errors = [];

  if (status !== undefined && status !== '') {
    if (
      typeof status !== 'string' ||
      !ALLOWED_QUERY_STATUSES.has(status.toLowerCase().trim())
    ) {
      errors.push({
        field: 'status',
        message: `status must be one of: ${Array.from(ALLOWED_QUERY_STATUSES).join(', ')}`,
      });
    }
  }

  if (type !== undefined && type !== '') {
    if (typeof type !== 'string' || type.trim().length > 50) {
      errors.push({
        field: 'type',
        message: 'type must be a string up to 50 characters',
      });
    }
  }

  const rawSearch = search ?? q;
  if (rawSearch !== undefined && rawSearch !== '') {
    if (typeof rawSearch !== 'string' || rawSearch.length > 100) {
      errors.push({
        field: search !== undefined ? 'search' : 'q',
        message: 'search query must be a string up to 100 characters',
      });
    }
  }

  if (errors.length > 0) {
    return next(new AppError('Invalid query parameters for device listing', 400, errors));
  }

  return next();
}
