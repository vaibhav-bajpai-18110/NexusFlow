const EvaluationHistory = require("../models/EvaluationHistory");
async function saveEvaluationResult(result) {
  if (!result || typeof result !== "object") {
    throw new Error("Evaluation result is required");
  }
  return EvaluationHistory.create({
    ruleId: result.ruleId,
    ruleName: result.ruleName || "",
    deviceId: result.deviceId,
    telemetryId: result.telemetryId || null,
    metric: result.metric,
    value: result.value,
    operator: result.operator,
    threshold: result.threshold,
    matched: result.matched,
    triggered: result.triggered ?? result.matched,
    action: result.action ?? null,
    reason: result.reason || "",
    telemetryTimestamp: result.telemetryTimestamp || null,
    evaluatedAt: result.evaluatedAt || new Date()
  });
}
async function getEvaluationHistory(filters = {}) {
  const query = {};
  if (filters.deviceId) {
    query.deviceId = filters.deviceId.trim().toUpperCase();
  }
  if (filters.ruleId) {
    query.ruleId = filters.ruleId.trim().toUpperCase();
  }
  const requestedLimit = Number(filters.limit);
  const limit = Number.isFinite(requestedLimit) && requestedLimit > 0
    ? Math.min(Math.floor(requestedLimit), 1000)
    : 50;
  return EvaluationHistory.find(query)
    .sort({ evaluatedAt: -1 })
    .limit(limit);
}
async function getHistoryByDevice(deviceId, options = {}) {
  if (typeof deviceId !== "string" || !deviceId.trim()) {
    throw new Error("Device ID is required");
  }
  return getEvaluationHistory({ ...options, deviceId });
}
async function getHistoryByRule(ruleId, options = {}) {
  if (typeof ruleId !== "string" || !ruleId.trim()) {
    throw new Error("Rule ID is required");
  }
  return getEvaluationHistory({ ...options, ruleId });
}
module.exports = {
  saveEvaluationResult,
  getEvaluationHistory,
  getHistoryByDevice,
  getHistoryByRule
};
