import {
  getDeviceById,
  getLatestTelemetryFromDB,
  getTelemetryHistoryFromDB,
  getTelemetryStatsFromDB,
  saveTelemetry,
  saveTelemetryBatch,
} from '../services/persistence.service.js';
import { AppError } from '../utils/AppError.js';

/**
 * Ingest single or batch telemetry data.
 * POST /api/telemetry, POST /api/telemetry/ingest, POST /api/telemetry/batch
 */
export async function ingestTelemetry(req, res, next) {
  try {
    if (req.isBatchTelemetry) {
      const records = await saveTelemetryBatch(req.validatedTelemetry);
      return res.status(201).json({
        success: true,
        status: 'success',
        message: 'Batch telemetry data ingested successfully',
        count: records.length,
        data: records,
      });
    }

    const record = await saveTelemetry(req.validatedTelemetry);
    return res.status(201).json({
      success: true,
      status: 'success',
      message: 'Telemetry data ingested successfully',
      data: record,
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * Primary telemetry retrieval endpoint with device-wise filtering and query validation.
 * GET /api/telemetry
 * GET /api/telemetry/:deviceId
 * Supports: deviceId, startDate/from, endDate/to, metric, sort, limit, page.
 */
export async function getTelemetry(req, res, next) {
  try {
    const deviceId =
      req.normalizedDeviceId ||
      (req.params.deviceId ? req.params.deviceId.trim().toUpperCase() : null) ||
      (req.query.deviceId ? req.query.deviceId.trim().toUpperCase() : null);

    if (deviceId) {
      const device = await getDeviceById(deviceId);
      if (!device) {
        return next(new AppError(`Device with ID "${deviceId}" not found`, 404));
      }
    }

    const options = {
      deviceId,
      startDate: req.validatedStartDate,
      endDate: req.validatedEndDate,
      metric: req.validatedMetric,
      sort: req.validatedSort,
      limit: req.validatedLimit,
      page: req.validatedPage,
    };

    const result = await getTelemetryHistoryFromDB(options);

    return res.status(200).json({
      success: true,
      status: 'ok',
      count: result.records.length,
      pagination: {
        total: result.total,
        page: result.page,
        limit: result.limit,
        totalPages: result.totalPages,
      },
      data: result.records,
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * Get latest telemetry snapshot for all devices or a single device.
 * GET /api/telemetry/latest
 * GET /api/telemetry/devices/:deviceId/latest
 * GET /api/telemetry/:deviceId/latest
 */
export async function getLatestTelemetry(req, res, next) {
  try {
    const rawDeviceId = req.params.deviceId || req.query.deviceId;
    const deviceId =
      req.normalizedDeviceId || (rawDeviceId ? rawDeviceId.trim().toUpperCase() : null);

    if (deviceId) {
      const device = await getDeviceById(deviceId);
      if (!device) {
        return next(new AppError(`Device with ID "${deviceId}" not found`, 404));
      }

      const data = await getLatestTelemetryFromDB(deviceId);
      if (!data) {
        return next(new AppError(`No telemetry found for device "${deviceId}"`, 404));
      }

      return res.status(200).json({
        success: true,
        status: 'ok',
        data,
      });
    }

    const allLatest = await getLatestTelemetryFromDB();
    return res.status(200).json({
      success: true,
      status: 'ok',
      count: allLatest.length,
      data: allLatest,
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * Get recent telemetry history with optional deviceId and limit filters.
 * Alias for getTelemetry to maintain backwards compatibility.
 * GET /api/telemetry/history
 */
export function getTelemetryHistory(req, res, next) {
  return getTelemetry(req, res, next);
}

/**
 * Get runtime telemetry ingestion statistics.
 * GET /api/telemetry/stats
 */
export async function getTelemetryStats(_req, res, next) {
  try {
    const stats = await getTelemetryStatsFromDB();

    return res.status(200).json({
      success: true,
      status: 'ok',
      data: stats,
    });
  } catch (err) {
    return next(err);
  }
}
