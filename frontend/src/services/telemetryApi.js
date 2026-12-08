import { apiRequest } from './apiClient.js';

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export async function fetchLatestTelemetry({ deviceId, signal } = {}) {
  const query = new URLSearchParams();
  if (deviceId) query.set('deviceId', deviceId);
  const suffix = query.size ? `?${query.toString()}` : '';
  const payload = await apiRequest(`/telemetry/latest${suffix}`, { signal });

  if (payload?.data == null) return [];
  if (Array.isArray(payload.data)) {
    if (payload.data.some((record) => !isRecord(record))) {
      throw new Error('The latest telemetry response contains an invalid record.');
    }
    return payload.data;
  }
  if (isRecord(payload.data)) return [payload.data];
  throw new Error('The latest telemetry response has an invalid data value.');
}

export async function fetchTelemetryHistory({ deviceId, limit = 50, signal } = {}) {
  const query = new URLSearchParams({ limit: String(limit) });
  if (deviceId) query.set('deviceId', deviceId);
  const payload = await apiRequest(`/telemetry/history?${query.toString()}`, { signal });

  if (!Array.isArray(payload?.data)) {
    throw new Error('The telemetry history response is missing its data array.');
  }
  if (payload.data.some((record) => !isRecord(record))) {
    throw new Error('The telemetry history response contains an invalid record.');
  }
  return payload.data;
}

export async function fetchTelemetryStats({ signal } = {}) {
  const payload = await apiRequest('/telemetry/stats', { signal });
  if (!payload?.data || typeof payload.data !== 'object' || Array.isArray(payload.data)) {
    throw new Error('The telemetry statistics response is missing its data record.');
  }
  return payload.data;
}
