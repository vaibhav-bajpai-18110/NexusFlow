import { apiRequest } from './apiClient.js';

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export async function fetchDevices({ signal } = {}) {
  const payload = await apiRequest('/devices', { signal });
  if (!Array.isArray(payload?.data)) {
    throw new Error('The device list response is missing its data array.');
  }
  if (payload.data.some((device) => !isRecord(device))) {
    throw new Error('The device list response contains an invalid device record.');
  }
  return payload.data;
}

export async function fetchDeviceStats({ signal } = {}) {
  const payload = await apiRequest('/devices/stats', { signal });
  if (!isRecord(payload?.data)) {
    throw new Error('The device statistics response is missing its data record.');
  }
  return payload.data;
}

export async function fetchDevice(deviceId, { signal } = {}) {
  const payload = await apiRequest(`/devices/${encodeURIComponent(deviceId)}`, { signal });
  if (!isRecord(payload?.data)) {
    throw new Error('The device details response is missing its data record.');
  }
  return payload.data;
}

export async function registerDevice(device, { signal } = {}) {
  const payload = await apiRequest('/devices', {
    method: 'POST',
    signal,
    body: JSON.stringify(device),
  });
  if (!isRecord(payload?.data)) {
    throw new Error('The registration response is missing its device record.');
  }
  return payload.data;
}
