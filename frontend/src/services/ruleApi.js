import { apiRequest } from './apiClient.js';

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export async function fetchRules({ signal } = {}) {
  const payload = await apiRequest('/rules', { signal });
  if (!Array.isArray(payload?.data)) {
    throw new Error('The rules response is missing its data array.');
  }
  if (payload.data.some((rule) => !isRecord(rule))) {
    throw new Error('The rules response contains an invalid rule record.');
  }
  return payload.data;
}

export async function createRule(rule, { signal } = {}) {
  const payload = await apiRequest('/rules', {
    method: 'POST',
    signal,
    body: JSON.stringify(rule),
  });
  if (!isRecord(payload?.data)) {
    throw new Error('The rule creation response is missing its rule record.');
  }
  return payload.data;
}

export async function updateRule(ruleId, changes, { signal } = {}) {
  const payload = await apiRequest(`/rules/${encodeURIComponent(ruleId)}`, {
    method: 'PATCH',
    signal,
    body: JSON.stringify(changes),
  });
  if (!isRecord(payload?.data)) {
    throw new Error('The rule update response is missing its rule record.');
  }
  return payload.data;
}

export async function deleteRule(ruleId, { signal } = {}) {
  const payload = await apiRequest(`/rules/${encodeURIComponent(ruleId)}`, {
    method: 'DELETE',
    signal,
  });
  if (!isRecord(payload?.data)) {
    throw new Error('The rule deletion response is missing its rule record.');
  }
  return payload.data;
}
