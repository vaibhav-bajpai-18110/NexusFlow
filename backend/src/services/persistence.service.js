import mongoose from 'mongoose';
import Device from '../models/Device.js';
import Rule from '../models/Rule.js';
import Telemetry from '../models/Telemetry.js';
import { AppError } from '../utils/AppError.js';
import { deviceService } from './device.service.js';
import { ruleService } from './rule.service.js';
import { telemetryService } from './telemetry.service.js';

const pendingWrites = new Set();
const writeErrors = [];
const persistedTelemetryRecords = new WeakSet();
const persistedDeviceRecords = new WeakSet();
const persistedRuleRecords = new WeakSet();
let listenersInitialized = false;

/**
 * Escapes special regular expression characters from user-supplied query text.
 * @param {string} value
 * @returns {string}
 */
function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Converts a Mongoose Telemetry document into a normalized API telemetry record.
 * @param {object} doc
 * @returns {object}
 */
export function toTelemetryRecord(doc) {
  const timestamp = doc.timestamp ? new Date(doc.timestamp).toISOString() : new Date().toISOString();
  const receivedAt = doc.receivedAt ? new Date(doc.receivedAt).toISOString() : timestamp;
  const metrics =
    doc.metrics && typeof doc.metrics === 'object' && Object.keys(doc.metrics).length > 0
      ? { ...doc.metrics }
      : doc.metric && doc.value !== null && doc.value !== undefined
        ? { [doc.metric]: doc.value }
        : {};

  return {
    deviceId: doc.deviceId,
    sensorId: doc.sensorId || null,
    timestamp,
    metric: doc.metric || Object.keys(metrics)[0] || null,
    value: doc.value ?? (Object.keys(metrics).length > 0 ? metrics[Object.keys(metrics)[0]] : null),
    unit: doc.unit || '',
    metrics,
    ...metrics,
    receivedAt,
    ingestedAt: receivedAt,
    metadata: doc.metadata || {},
  };
}

/**
 * Converts an incoming telemetry record into a Mongoose Telemetry document payload.
 * @param {object} record
 * @returns {object}
 */
export function toTelemetryDocument(record) {
  const metrics = record.metrics && typeof record.metrics === 'object' ? { ...record.metrics } : {};
  const metricKeys = Object.keys(metrics);
  const primaryMetric = record.metric || metricKeys[0] || null;
  const primaryValue =
    record.value !== undefined && record.value !== null
      ? Number(record.value)
      : primaryMetric && metrics[primaryMetric] !== undefined
        ? Number(metrics[primaryMetric])
        : null;

  const normalizedDeviceId = record.deviceId
    ? String(record.deviceId).trim().toUpperCase()
    : record.deviceId;

  return {
    deviceId: normalizedDeviceId,
    sensorId: record.sensorId || null,
    timestamp: new Date(record.timestamp || Date.now()),
    metric: primaryMetric,
    value: primaryValue,
    unit: record.unit || '',
    metrics,
    receivedAt: new Date(record.receivedAt || record.ingestedAt || Date.now()),
    metadata: record.metadata || {},
  };
}

/**
 * Builds a latest telemetry snapshot payload from a telemetry record.
 * @param {object} record
 * @returns {object}
 */
function toLatestSnapshot(record) {
  return {
    deviceId: record.deviceId,
    status: 'online',
    lastSeen: record.receivedAt || record.ingestedAt,
    lastTimestamp: record.timestamp,
    metrics: record.metrics || {},
    ...(record.metrics || {}),
  };
}

/**
 * Schedules an asynchronous database write operation without blocking caller.
 * @param {Function} operation
 */
function scheduleWrite(operation) {
  if (mongoose.connection.readyState !== 1) {
    return;
  }

  const task = Promise.resolve()
    .then(operation)
    .catch((error) => {
      console.error('[Persistence] Async write error:', error.message);
      writeErrors.push(error);
    })
    .finally(() => {
      pendingWrites.delete(task);
    });

  pendingWrites.add(task);
}

/**
 * Flushes all pending database write operations.
 * @returns {Promise<void>}
 */
export async function flushPersistence() {
  while (pendingWrites.size > 0) {
    await Promise.allSettled([...pendingWrites]);
  }

  if (writeErrors.length > 0) {
    const error = writeErrors.shift();
    throw error;
  }
}

/**
 * Converts a Mongoose Device document into a clean API record.
 * @param {object} doc
 */
export function toDeviceRecord(doc) {
  return {
    deviceId: doc.deviceId,
    id: doc.deviceId,
    name: doc.name,
    type: doc.deviceType || doc.type || 'General',
    unit: doc.unit || '',
    status: doc.status || 'offline',
    location: typeof doc.location === 'string' ? doc.location : doc.location?.label || '',
    description: doc.description || '',
    metadata: doc.metadata || {},
    lastValue: doc.lastValue ?? null,
    lastMetrics: doc.lastMetrics || {},
    lastSeen: doc.lastSeen ? new Date(doc.lastSeen).toISOString() : null,
    createdAt: doc.createdAt ? new Date(doc.createdAt).toISOString() : new Date().toISOString(),
    updatedAt: doc.updatedAt ? new Date(doc.updatedAt).toISOString() : new Date().toISOString(),
  };
}

export function toDeviceDocument(record) {
  return {
    deviceId: record.deviceId,
    name: (record.name || record.deviceId).toString().trim(),
    deviceType: (record.type || 'General').toString().trim(),
    unit: (record.unit || '').toString().trim(),
    status: (record.status || 'offline').toString().toLowerCase().trim(),
    location: record.location || '',
    description: (record.description || '').toString().trim(),
    lastValue: record.lastValue ?? null,
    lastMetrics: record.lastMetrics || {},
    lastSeen: record.lastSeen ? new Date(record.lastSeen) : null,
    metadata: record.metadata || {},
  };
}

/**
 * Initializes database persistence layer, synchronizing in-memory registries
 * with MongoDB (coordinating with Manya's database layer).
 */
export async function initializePersistence() {
  if (mongoose.connection.readyState !== 1) {
    console.log('[Persistence] MongoDB not connected; running in in-memory mode.');
    return;
  }

  // 1. Synchronize Devices
  const savedDevices = await Device.find().lean();
  const savedDeviceIds = new Set();

  for (const doc of savedDevices) {
    const record = toDeviceRecord(doc);
    const key = record.deviceId.toUpperCase();
    deviceService.devices.set(key, record);
    savedDeviceIds.add(key);
  }

  const saveDeviceListener = (record) => {
    if (persistedDeviceRecords.has(record)) {
      return;
    }
    scheduleWrite(() =>
      Device.findOneAndUpdate(
        { deviceId: record.deviceId },
        { $set: toDeviceDocument(record) },
        { upsert: true, runValidators: true }
      )
    );
  };

  if (!listenersInitialized) {
    deviceService.on('deviceCreated', saveDeviceListener);
    deviceService.on('deviceUpdated', saveDeviceListener);
    deviceService.on('deviceDiscovered', saveDeviceListener);
    deviceService.on('deviceTelemetryUpdated', saveDeviceListener);

    deviceService.on('deviceDeleted', (record) => {
      if (persistedDeviceRecords.has(record)) {
        return;
      }
      scheduleWrite(() => Device.deleteOne({ deviceId: record.deviceId }));
    });
  }

  // Seed default demo devices in MongoDB if not already present
  for (const record of deviceService.devices.values()) {
    if (!savedDeviceIds.has(record.deviceId.toUpperCase())) {
      saveDeviceListener(record);
    }
  }

  // 2. Synchronize Telemetry
  const savedTelemetry = await Telemetry.find()
    .sort({ timestamp: -1 })
    .limit(telemetryService.maxHistory)
    .lean();

  if (savedTelemetry.length > 0) {
    telemetryService.history = savedTelemetry.reverse().map(toTelemetryRecord);

    telemetryService.latestByDevice.clear();
    for (const record of telemetryService.history) {
      const deviceKey = record.deviceId.toString().toUpperCase().trim();
      telemetryService.latestByDevice.set(deviceKey, toLatestSnapshot(record));
    }
    telemetryService.totalEventsReceived = telemetryService.history.length;
  }

  if (!listenersInitialized) {
    telemetryService.on('telemetry', (record, options = {}) => {
      if (options.skipPersistence || persistedTelemetryRecords.has(record)) {
        return;
      }
      scheduleWrite(() => Telemetry.create(toTelemetryDocument(record)));
    });
  }

  // 3. Synchronize Rules
  const savedRules = await Rule.find().lean();
  for (const doc of savedRules) {
    ruleService.rules.set(doc.ruleId.toUpperCase(), {
      ...doc,
      condition: { ...doc.condition },
      action: { ...doc.action },
    });
  }

  const saveRuleListener = (rule) => {
    if (persistedRuleRecords.has(rule)) {
      return;
    }
    scheduleWrite(() =>
      Rule.findOneAndUpdate(
        { ruleId: rule.ruleId },
        { $set: rule },
        { upsert: true, runValidators: true }
      )
    );
  };

  if (!listenersInitialized) {
    ruleService.on('ruleCreated', saveRuleListener);
    ruleService.on('ruleUpdated', saveRuleListener);
    ruleService.on('ruleDeleted', (rule) => {
      if (persistedRuleRecords.has(rule)) {
        return;
      }
      scheduleWrite(() => Rule.deleteOne({ ruleId: rule.ruleId }));
    });
    listenersInitialized = true;
  }

  await flushPersistence();

  console.log(
    `[Persistence] Successfully synchronized with MongoDB: ${savedDevices.length} devices, ${savedTelemetry.length} telemetry records, ${savedRules.length} rules.`
  );
}

/**
 * Saves a telemetry record to MongoDB (Manya's database service interface).
 * Fallback to in-memory telemetryService if database is not connected.
 * @param {object} telemetryData
 * @returns {Promise<object>}
 */
export async function saveTelemetry(telemetryData) {
  if (isDatabaseConnected()) {
    const doc = await Telemetry.create(toTelemetryDocument(telemetryData));
    const normalized = toTelemetryRecord(doc);
    persistedTelemetryRecords.add(normalized);
    return telemetryService.ingest(normalized, { skipPersistence: true });
  }
  return telemetryService.ingest(telemetryData);
}

/**
 * Saves a batch of telemetry records to MongoDB and updates in-memory services.
 * Fallback to in-memory telemetryService if database is not connected.
 * @param {Array<object>} telemetryList
 * @returns {Promise<Array<object>>}
 */
export async function saveTelemetryBatch(telemetryList) {
  if (isDatabaseConnected()) {
    const docsPayload = telemetryList.map(toTelemetryDocument);
    const createdDocs = await Telemetry.insertMany(docsPayload, { ordered: true });
    return createdDocs.map((doc) => {
      const normalized = toTelemetryRecord(doc);
      persistedTelemetryRecords.add(normalized);
      return telemetryService.ingest(normalized, { skipPersistence: true });
    });
  }
  return telemetryService.ingestBatch(telemetryList);
}

/**
 * Retrieves telemetry history with filtering, sorting, and pagination from MongoDB.
 * Fallback to in-memory telemetryService when database is not connected.
 * @param {object} [options]
 * @returns {Promise<{total: number, page: number, limit: number, totalPages: number, records: Array<object>}>}
 */
export async function getTelemetryHistoryFromDB(options = {}) {
  if (!isDatabaseConnected()) {
    return telemetryService.getHistory(options);
  }

  const {
    deviceId,
    startDate,
    endDate,
    metric,
    sort = 'desc',
    limit = 50,
    page = 1,
  } = options;

  const effectiveLimit = Math.min(Math.max(1, Number(limit) || 50), telemetryService.maxHistory);
  const effectivePage = Math.max(1, Number(page) || 1);
  const skip = (effectivePage - 1) * effectiveLimit;

  const query = {};
  if (deviceId) {
    query.deviceId = new RegExp(`^${escapeRegExp(deviceId.trim())}$`, 'i');
  }
  if (startDate || endDate) {
    query.timestamp = {};
    if (startDate) query.timestamp.$gte = new Date(startDate);
    if (endDate) query.timestamp.$lte = new Date(endDate);
  }
  if (metric) {
    const trimmedMetric = metric.trim();
    query.$or = [
      { metric: trimmedMetric },
      { [`metrics.${trimmedMetric}`]: { $exists: true } },
    ];
  }

  const sortOrder = sort === 'asc' ? 1 : -1;

  const [docs, total] = await Promise.all([
    Telemetry.find(query)
      .sort({ timestamp: sortOrder })
      .skip(skip)
      .limit(effectiveLimit)
      .lean(),
    Telemetry.countDocuments(query),
  ]);

  return {
    total,
    page: effectivePage,
    limit: effectiveLimit,
    totalPages: Math.ceil(total / effectiveLimit) || 1,
    records: docs.map(toTelemetryRecord),
  };
}

/**
 * Retrieves latest telemetry snapshot for a device or all devices from MongoDB.
 * Fallback to in-memory telemetryService when database is not connected.
 * @param {string} [deviceId]
 * @returns {Promise<object|Array<object>|null>}
 */
export async function getLatestTelemetryFromDB(deviceId) {
  if (!isDatabaseConnected()) {
    return telemetryService.getLatest(deviceId);
  }

  if (deviceId) {
    const doc = await Telemetry.findOne({
      deviceId: new RegExp(`^${escapeRegExp(deviceId.trim())}$`, 'i'),
    })
      .sort({ timestamp: -1 })
      .lean();

    if (doc) {
      return toLatestSnapshot(toTelemetryRecord(doc));
    }
    return telemetryService.getLatest(deviceId);
  }

  const docs = await Telemetry.aggregate([
    { $sort: { timestamp: -1 } },
    {
      $group: {
        _id: { $toUpper: '$deviceId' },
        doc: { $first: '$$ROOT' },
      },
    },
    { $replaceRoot: { newRoot: '$doc' } },
  ]);

  if (Array.isArray(docs) && docs.length > 0) {
    return docs.map((d) => toLatestSnapshot(toTelemetryRecord(d)));
  }

  return telemetryService.getLatest();
}

/**
 * Retrieves operational telemetry stats from MongoDB or in-memory service.
 * @returns {Promise<object>}
 */
export async function getTelemetryStatsFromDB() {
  if (!isDatabaseConnected()) {
    return telemetryService.getStats();
  }

  const [totalStored, distinctDevices] = await Promise.all([
    Telemetry.countDocuments(),
    Telemetry.distinct('deviceId'),
  ]);

  const memStats = telemetryService.getStats();
  return {
    totalEventsReceived: Math.max(totalStored, memStats.totalEventsReceived),
    activeDevicesCount: Math.max(distinctDevices.length, memStats.activeDevicesCount),
    bufferedHistoryCount: memStats.bufferedHistoryCount,
    totalPersistedRecords: totalStored,
  };
}

/**
 * Retrieves telemetry records for a device from MongoDB (Manya's database service interface).
 * Fallback to in-memory telemetryService if database is not connected.
 * @param {string} deviceId
 * @returns {Promise<Array<object>>}
 */
export async function getTelemetryByDevice(deviceId) {
  if (!deviceId || typeof deviceId !== 'string') {
    throw new Error('A valid deviceId is required');
  }

  if (isDatabaseConnected()) {
    return await Telemetry.find({ deviceId }).sort({ timestamp: -1 });
  }

  const result = telemetryService.getHistory({ deviceId, limit: 1000 });
  return result.records;
}

/**
 * Retrieves errors recorded during async persistence writes.
 * @returns {Array<Error>}
 */
export function getPersistenceErrors() {
  return [...writeErrors];
}

/**
 * Clears recorded persistence errors.
 */
export function clearPersistenceErrors() {
  writeErrors.length = 0;
}

/**
 * Checks whether MongoDB is actively connected.
 * @returns {boolean}
 */
export function isDatabaseConnected() {
  return mongoose.connection.readyState === 1;
}

function inferDeviceUnit(type = '') {
  const t = type.toLowerCase();
  if (t.includes('temp')) return '°C';
  if (t.includes('pressure')) return 'bar';
  if (t.includes('vibration')) return 'mm/s';
  if (t.includes('humidity')) return '%';
  return '';
}

/**
 * Saves/registers a device record to MongoDB and syncs in-memory registry.
 * Fallback to in-memory deviceService if database is not connected.
 * @param {object} deviceData
 * @returns {Promise<object>}
 */
export async function saveDevice(deviceData) {
  const rawId = deviceData.deviceId ?? deviceData.device_id ?? deviceData.id;
  const normalizedId = rawId ? rawId.toString().toUpperCase().trim() : '';

  if (!normalizedId) {
    throw new AppError('deviceId is required', 400, [
      { field: 'deviceId', message: 'deviceId is required' },
    ]);
  }

  if (isDatabaseConnected()) {
    const existing = await Device.findOne({ deviceId: normalizedId }).lean();
    if (existing) {
      throw new AppError(`Device with ID "${normalizedId}" already exists`, 409, [
        {
          field: 'deviceId',
          message: `Device ID "${normalizedId}" is already registered`,
        },
      ]);
    }

    const type =
      deviceData.type && deviceData.type.trim() ? deviceData.type.trim() : 'General';
    const unit =
      deviceData.unit !== undefined && deviceData.unit !== null && deviceData.unit !== ''
        ? deviceData.unit.trim()
        : inferDeviceUnit(type);

    const docData = toDeviceDocument({
      ...deviceData,
      deviceId: normalizedId,
      type,
      unit,
    });

    const created = await Device.create(docData);
    const record = toDeviceRecord(created);
    persistedDeviceRecords.add(record);
    deviceService.devices.set(normalizedId, record);
    deviceService.emit('deviceCreated', record);
    return record;
  }

  return deviceService.create(deviceData);
}

/**
 * Retrieves a device by its deviceId from MongoDB or in-memory registry.
 * @param {string} deviceId
 * @returns {Promise<object|null>}
 */
export async function getDeviceById(deviceId) {
  if (!deviceId) return null;
  const normalizedId = deviceId.toString().toUpperCase().trim();

  if (isDatabaseConnected()) {
    const doc = await Device.findOne({ deviceId: normalizedId }).lean();
    if (doc) {
      const record = toDeviceRecord(doc);
      deviceService.devices.set(normalizedId, record);
      return record;
    }
    return null;
  }

  return deviceService.getById(normalizedId);
}

/**
 * Retrieves all devices matching optional filters from MongoDB or in-memory registry.
 * @param {object} [filter]
 * @returns {Promise<Array<object>>}
 */
export async function getAllDevices(filter = {}) {
  if (isDatabaseConnected()) {
    const query = {};
    if (filter.status) {
      query.status = filter.status.toLowerCase().trim();
    }
    if (filter.type) {
      query.deviceType = new RegExp(`^${escapeRegExp(filter.type.trim())}$`, 'i');
    }
    if (filter.search) {
      const q = escapeRegExp(filter.search.trim());
      query.$or = [
        { deviceId: new RegExp(q, 'i') },
        { name: new RegExp(q, 'i') },
        { location: new RegExp(q, 'i') },
      ];
    }

    const docs = await Device.find(query).sort({ deviceId: 1 }).lean();
    const records = docs.map(toDeviceRecord);
    for (const r of records) {
      deviceService.devices.set(r.deviceId.toUpperCase(), r);
    }
    return records;
  }

  return deviceService.getAll(filter);
}

/**
 * Updates a device in MongoDB and syncs in-memory registry.
 * @param {string} deviceId
 * @param {object} updateData
 * @returns {Promise<object|null>}
 */
export async function updateDeviceInDB(deviceId, updateData) {
  if (!deviceId) return null;
  const normalizedId = deviceId.toString().toUpperCase().trim();

  if (isDatabaseConnected()) {
    const updatePayload = {};
    if (updateData.name !== undefined) updatePayload.name = updateData.name.trim();
    if (updateData.type !== undefined) {
      const trimmedType = updateData.type.trim();
      if (trimmedType) updatePayload.deviceType = trimmedType;
    }
    if (updateData.unit !== undefined) updatePayload.unit = updateData.unit.trim();
    if (updateData.status !== undefined) updatePayload.status = updateData.status.toLowerCase().trim();
    if (updateData.location !== undefined) updatePayload.location = updateData.location;
    if (updateData.description !== undefined) updatePayload.description = updateData.description.trim();
    if (updateData.lastValue !== undefined) updatePayload.lastValue = updateData.lastValue;
    if (updateData.metadata !== undefined) updatePayload.metadata = updateData.metadata;

    const doc = await Device.findOneAndUpdate(
      { deviceId: normalizedId },
      { $set: updatePayload },
      { new: true, runValidators: true }
    ).lean();

    if (!doc) {
      return null;
    }

    const record = toDeviceRecord(doc);
    persistedDeviceRecords.add(record);
    deviceService.devices.set(normalizedId, record);
    deviceService.emit('deviceUpdated', record);
    return record;
  }

  return deviceService.update(deviceId, updateData);
}

/**
 * Deletes a device from MongoDB and syncs in-memory registry.
 * @param {string} deviceId
 * @returns {Promise<boolean>}
 */
export async function deleteDeviceFromDB(deviceId) {
  if (!deviceId) return false;
  const normalizedId = deviceId.toString().toUpperCase().trim();

  if (isDatabaseConnected()) {
    const result = await Device.deleteOne({ deviceId: normalizedId });
    if (result.deletedCount > 0) {
      const existing = deviceService.devices.get(normalizedId);
      deviceService.devices.delete(normalizedId);
      if (existing) {
        persistedDeviceRecords.add(existing);
        deviceService.emit('deviceDeleted', existing);
      }
      return true;
    }
    return false;
  }

  return deviceService.delete(deviceId);
}

/**
 * Computes device registry stats from MongoDB or in-memory registry.
 * @returns {Promise<object>}
 */
export async function getDeviceStatsFromDB() {
  if (!isDatabaseConnected()) {
    return deviceService.getStats();
  }

  const all = await getAllDevices();
  const online = all.filter((d) => d.status === 'online').length;
  const offline = all.filter((d) => d.status === 'offline').length;

  const byType = {};
  for (const d of all) {
    byType[d.type] = (byType[d.type] || 0) + 1;
  }

  return {
    totalDevices: all.length,
    devicesOnline: online,
    devicesOffline: offline,
    byType,
  };
}

/**
 * Converts a Mongoose Rule document into a clean API rule object.
 * @param {object} doc
 * @returns {object}
 */
function toRuleRecord(doc) {
  return {
    ruleId: doc.ruleId,
    name: doc.name,
    description: doc.description || '',
    deviceId: doc.deviceId,
    metric: doc.metric,
    condition: {
      operator: doc.condition?.operator || '>',
      threshold: Number(doc.condition?.threshold ?? 0),
      window: doc.condition?.window || { type: 'none', size: 1 },
    },
    action: {
      type: doc.action?.type || 'alert',
      severity: doc.action?.severity || 'warning',
      message: doc.action?.message || `${doc.name} triggered`,
    },
    status: doc.status || 'active',
    enabled: doc.enabled !== undefined ? Boolean(doc.enabled) : doc.status !== 'disabled',
    lastTriggeredAt: doc.lastTriggeredAt ? new Date(doc.lastTriggeredAt).toISOString() : null,
    createdAt: doc.createdAt ? new Date(doc.createdAt).toISOString() : new Date().toISOString(),
    updatedAt: doc.updatedAt ? new Date(doc.updatedAt).toISOString() : new Date().toISOString(),
  };
}

/**
 * Creates a rule in MongoDB (when connected) and syncs ruleService cache.
 * @param {object} ruleData
 * @returns {Promise<object>}
 */
export async function saveRuleToDB(ruleData) {
  if (!isDatabaseConnected()) {
    return ruleService.create(ruleData);
  }

  const rawId = ruleData.ruleId || ruleData.id || ruleService.generateRuleId();
  const normalizedId = rawId.toString().toUpperCase().trim();

  const existing = await Rule.findOne({ ruleId: normalizedId }).lean();
  if (existing) {
    const err = new Error(`Rule with ID "${normalizedId}" already exists`);
    err.statusCode = 409;
    throw err;
  }

  const isEnabled =
    ruleData.enabled !== undefined
      ? Boolean(ruleData.enabled)
      : ruleData.status
        ? ruleData.status.toLowerCase() === 'active'
        : true;

  const docPayload = {
    ruleId: normalizedId,
    name: ruleData.name.trim(),
    description: ruleData.description ? ruleData.description.trim() : '',
    deviceId: ruleData.deviceId.trim().toUpperCase(),
    metric: ruleData.metric.trim(),
    condition: {
      operator: ruleData.condition.operator.trim(),
      threshold: Number(ruleData.condition.threshold),
      window: ruleData.condition.window || { type: 'none', size: 1 },
    },
    action: {
      type: ruleData.action?.type ? ruleData.action.type.trim().toLowerCase() : 'alert',
      severity: ruleData.action?.severity ? ruleData.action.severity.trim().toLowerCase() : 'warning',
      message: ruleData.action?.message ? ruleData.action.message.trim() : `${ruleData.name} triggered`,
    },
    status: isEnabled ? 'active' : 'disabled',
    enabled: isEnabled,
    lastTriggeredAt: null,
  };

  const created = await Rule.create(docPayload);
  const record = toRuleRecord(created);
  persistedRuleRecords.add(record);
  ruleService.rules.set(normalizedId, record);
  ruleService.emit('ruleCreated', record);
  return record;
}

/**
 * Retrieves rules matching optional filters from MongoDB or in-memory ruleService.
 * @param {object} [filter]
 * @returns {Promise<Array<object>>}
 */
export async function getRulesFromDB(filter = {}) {
  if (!isDatabaseConnected()) {
    return ruleService.getAll(filter);
  }

  const query = {};
  if (filter.deviceId) {
    const targetDevice = filter.deviceId.toUpperCase().trim();
    query.$or = [{ deviceId: targetDevice }, { deviceId: '*' }];
  }
  if (filter.status) {
    query.status = filter.status.toLowerCase().trim();
  }
  if (filter.enabled !== undefined && filter.enabled !== null && filter.enabled !== '') {
    query.enabled =
      typeof filter.enabled === 'boolean'
        ? filter.enabled
        : filter.enabled.toString().toLowerCase() === 'true';
  }
  if (filter.metric) {
    query.metric = new RegExp(`^${escapeRegExp(filter.metric.trim())}$`, 'i');
  }
  if (filter.severity) {
    query['action.severity'] = filter.severity.toLowerCase().trim();
  }
  if (filter.search) {
    const q = escapeRegExp(filter.search.trim());
    const searchCond = [
      { name: new RegExp(q, 'i') },
      { ruleId: new RegExp(q, 'i') },
      { description: new RegExp(q, 'i') },
      { deviceId: new RegExp(q, 'i') },
      { metric: new RegExp(q, 'i') },
    ];
    query.$and = query.$and ? [...query.$and, { $or: searchCond }] : [{ $or: searchCond }];
  }

  const docs = await Rule.find(query).sort({ ruleId: 1 }).lean();
  const records = docs.map(toRuleRecord);
  for (const r of records) {
    ruleService.rules.set(r.ruleId.toUpperCase(), r);
  }
  return records;
}

/**
 * Retrieves a single rule by ruleId from MongoDB or in-memory ruleService.
 * @param {string} id
 * @returns {Promise<object|null>}
 */
export async function getRuleByIdFromDB(id) {
  if (!id) return null;
  const normalizedId = id.toString().toUpperCase().trim();

  if (!isDatabaseConnected()) {
    return ruleService.getById(normalizedId);
  }

  const doc = await Rule.findOne({ ruleId: normalizedId }).lean();
  if (!doc) return null;
  const record = toRuleRecord(doc);
  ruleService.rules.set(normalizedId, record);
  return record;
}

/**
 * Updates an existing rule in MongoDB and syncs in-memory cache.
 * @param {string} id
 * @param {object} updateData
 * @returns {Promise<object|null>}
 */
export async function updateRuleInDB(id, updateData) {
  if (!id) return null;
  const normalizedId = id.toString().toUpperCase().trim();

  if (!isDatabaseConnected()) {
    return ruleService.update(normalizedId, updateData);
  }

  const existing = await getRuleByIdFromDB(normalizedId);
  if (!existing) return null;

  const isEnabled =
    updateData.enabled !== undefined
      ? Boolean(updateData.enabled)
      : updateData.status !== undefined
        ? updateData.status.toLowerCase() === 'active'
        : existing.enabled;

  const updatePayload = {
    name: updateData.name !== undefined ? updateData.name.trim() : existing.name,
    description:
      updateData.description !== undefined ? updateData.description.trim() : existing.description,
    deviceId:
      updateData.deviceId !== undefined
        ? updateData.deviceId.trim().toUpperCase()
        : existing.deviceId,
    metric: updateData.metric !== undefined ? updateData.metric.trim() : existing.metric,
    condition: {
      ...existing.condition,
      ...(updateData.condition || {}),
      threshold:
        updateData.condition?.threshold !== undefined
          ? Number(updateData.condition.threshold)
          : existing.condition.threshold,
    },
    action: {
      ...existing.action,
      ...(updateData.action || {}),
    },
    status: isEnabled ? 'active' : 'disabled',
    enabled: isEnabled,
  };

  const doc = await Rule.findOneAndUpdate(
    { ruleId: normalizedId },
    { $set: updatePayload },
    { new: true, runValidators: true }
  ).lean();

  if (!doc) return null;
  const record = toRuleRecord(doc);
  persistedRuleRecords.add(record);
  ruleService.rules.set(normalizedId, record);
  ruleService.emit('ruleUpdated', record);
  return record;
}

/**
 * Deletes a rule from MongoDB and removes it from in-memory cache.
 * @param {string} id
 * @returns {Promise<object|null>}
 */
export async function deleteRuleFromDB(id) {
  if (!id) return null;
  const normalizedId = id.toString().toUpperCase().trim();

  if (!isDatabaseConnected()) {
    return ruleService.delete(normalizedId);
  }

  const existing = await getRuleByIdFromDB(normalizedId);
  if (!existing) return null;

  await Rule.deleteOne({ ruleId: normalizedId });
  ruleService.rules.delete(normalizedId);
  persistedRuleRecords.add(existing);
  ruleService.emit('ruleDeleted', existing);
  return existing;
}
