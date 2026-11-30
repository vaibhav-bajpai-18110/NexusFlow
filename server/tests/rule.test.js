const test = require("node:test");
const assert = require("node:assert/strict");
const Rule = require("../src/models/Rule");
const validRule = {
  ruleId: "RULE-001",
  name: "High Temperature",
  deviceId: "device-001",
  metric: "temperature",
  condition: {
    operator: ">",
    threshold: 50
  }
};
test("accepts valid rule data", async () => {
  const rule = new Rule(validRule);
  await assert.doesNotReject(() => rule.validate());
});
test("requires ruleId", async () => {
  const rule = new Rule({ ...validRule, ruleId: undefined });
  await assert.rejects(() => rule.validate());
});
test("requires name", async () => {
  const rule = new Rule({ ...validRule, name: undefined });
  await assert.rejects(() => rule.validate());
});
test("requires deviceId", async () => {
  const rule = new Rule({ ...validRule, deviceId: undefined });
  await assert.rejects(() => rule.validate());
});
test("requires metric", async () => {
  const rule = new Rule({ ...validRule, metric: undefined });
  await assert.rejects(() => rule.validate());
});
test("requires condition operator", async () => {
  const rule = new Rule({
    ...validRule,
    condition: { threshold: 50 }
  });
  await assert.rejects(() => rule.validate());
});
test("requires condition threshold", async () => {
  const rule = new Rule({
    ...validRule,
    condition: { operator: ">" }
  });
  await assert.rejects(() => rule.validate());
});
test("rejects invalid condition operator", async () => {
  const rule = new Rule({
    ...validRule,
    condition: { operator: "invalid", threshold: 50 }
  });
  await assert.rejects(() => rule.validate());
});
test("rejects invalid action type", async () => {
  const rule = new Rule({
    ...validRule,
    action: { type: "invalid" }
  });
  await assert.rejects(() => rule.validate());
});
test("rejects invalid severity", async () => {
  const rule = new Rule({
    ...validRule,
    action: { severity: "invalid" }
  });
  await assert.rejects(() => rule.validate());
});
test("applies default values", () => {
  const rule = new Rule(validRule);
  assert.equal(rule.status, "active");
  assert.equal(rule.enabled, true);
  assert.equal(rule.action.type, "alert");
  assert.equal(rule.action.severity, "warning");
  assert.equal(rule.condition.window.type, "none");
  assert.equal(rule.condition.window.size, 1);
});
test("trims and uppercases identifiers", () => {
  const rule = new Rule({
    ...validRule,
    ruleId: " rule-002 ",
    deviceId: " device-001 "
  });
  assert.equal(rule.ruleId, "RULE-002");
  assert.equal(rule.deviceId, "DEVICE-001");
});
