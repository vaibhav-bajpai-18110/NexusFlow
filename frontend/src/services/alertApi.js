import { apiRequest } from './apiClient.js';

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export async function fetchAlerts({ limit = 100, acknowledged, signal } = {}) {
  const query = new URLSearchParams({ limit: String(limit) });
  if (acknowledged !== undefined) query.set('acknowledged', String(acknowledged));
  const payload = await apiRequest(`/alerts?${query.toString()}`, { signal });
  if (!Array.isArray(payload?.data)) {
    throw new Error('The alerts response is missing its data array.');
  }
  if (payload.data.some((alert) => !isRecord(alert))) {
    throw new Error('The alerts response contains an invalid alert record.');
  }
  return payload.data;
}

export async function fetchAlertStats({ signal } = {}) {
  const payload = await apiRequest('/alerts/stats', { signal });
  if (!isRecord(payload?.data)) {
    throw new Error('The alert statistics response is missing its data record.');
  }
  return payload.data;
}
