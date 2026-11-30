const test = require("node:test");
const assert = require("node:assert/strict");
const EvaluationHistory = require("../src/models/EvaluationHistory");
const {
  saveEvaluationResult,
  getEvaluationHistory,
  getHistoryByDevice,
  getHistoryByRule
} = require("../src/services/evaluationHistoryService");
const validResult = {
  ruleId: "rule-01",
  ruleName: "Temperature Alert",
  deviceId: "device-01",
  metric: "temperature",
  value: 35,
  operator: ">",
  threshold: 30,
  matched: true,
  evaluatedAt: new Date()
};
test("should accept a valid evaluation history record", () => {
  const record = new EvaluationHistory(validResult);
  assert.equal(record.validateSync(), undefined);
});
test("should reject a record without required fields", () => {
  const record = new EvaluationHistory({});
  const error = record.validateSync();
  assert.ok(error);
  assert.ok(error.errors.ruleId);
  assert.ok(error.errors.deviceId);
  assert.ok(error.errors.metric);
});
test("should reject an unsupported operator", () => {
  const record = new EvaluationHistory({
    ...validResult,
    operator: "INVALID"
  });
  assert.ok(record.validateSync().errors.operator);
});
test("should save an evaluation result with mapped fields", async (t) => {
  const originalCreate = EvaluationHistory.create;
  t.after(() => {
    EvaluationHistory.create = originalCreate;
  });
  EvaluationHistory.create = async (data) => data;
  const saved = await saveEvaluationResult(validResult);
  assert.equal(saved.ruleId, "rule-01");
  assert.equal(saved.deviceId, "device-01");
  assert.equal(saved.triggered, true);
  assert.equal(saved.value, 35);
});
test("should reject a missing evaluation result", async () => {
  await assert.rejects(
    saveEvaluationResult(null),
    /Evaluation result is required/
  );
});
test("should retrieve history with device and rule filters", async (t) => {
  const originalFind = EvaluationHistory.find;
  t.after(() => {
    EvaluationHistory.find = originalFind;
  });
  let capturedQuery;
  let capturedSort;
  let capturedLimit;
  EvaluationHistory.find = (query) => {
    capturedQuery = query;
    return {
      sort(value) {
        capturedSort = value;
        return this;
      },
      limit(value) {
        capturedLimit = value;
        return Promise.resolve([]);
      }
    };
  };
  await getEvaluationHistory({
    deviceId: " device-01 ",
    ruleId: " rule-01 ",
    limit: 25
  });
  assert.deepEqual(capturedQuery, {
    deviceId: "DEVICE-01",
    ruleId: "RULE-01"
  });
  assert.deepEqual(capturedSort, { evaluatedAt: -1 });
  assert.equal(capturedLimit, 25);
});
test("should retrieve history by device ID", async (t) => {
  const originalFind = EvaluationHistory.find;
  t.after(() => {
    EvaluationHistory.find = originalFind;
  });
  let capturedQuery;
  EvaluationHistory.find = (query) => {
    capturedQuery = query;
    return {
      sort() {
        return this;
      },
      limit() {
        return Promise.resolve([]);
      }
    };
  };
  await getHistoryByDevice("device-02");
  assert.deepEqual(capturedQuery, { deviceId: "DEVICE-02" });
});
test("should retrieve history by rule ID", async (t) => {
  const originalFind = EvaluationHistory.find;
  t.after(() => {
    EvaluationHistory.find = originalFind;
  });
  let capturedQuery;
  EvaluationHistory.find = (query) => {
    capturedQuery = query;
    return {
      sort() {
        return this;
      },
      limit() {
        return Promise.resolve([]);
      }
    };
  };
  await getHistoryByRule("rule-02");
  assert.deepEqual(capturedQuery, { ruleId: "RULE-02" });
});
test("should reject empty device and rule IDs", async () => {
  await assert.rejects(getHistoryByDevice(" "), /Device ID is required/);
  await assert.rejects(getHistoryByRule(" "), /Rule ID is required/);
});
