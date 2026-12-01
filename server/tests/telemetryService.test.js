
const test = require("node:test");
const assert = require("node:assert/strict");

const Telemetry = require("../src/models/Telemetry");
const {
  saveTelemetry,
  getTelemetryByDevice
} = require("../src/services/telemetryService");

// Helper to mock database queries.
const mockFind = (t, expectedFilter, expectedSort, records = []) => {
  const originalFind = Telemetry.find;

  Telemetry.find = (filter) => {
    assert.deepEqual(filter, expectedFilter);

    return {
      sort: (sortOrder) => {
        assert.deepEqual(sortOrder, expectedSort);
        return Promise.resolve(records);
      }
    };
  };

  t.after(() => {
    Telemetry.find = originalFind;
  });
};

// Test 1: Save valid telemetry.
test("should save valid telemetry through the service", async (t) => {
  const originalCreate = Telemetry.create;

  Telemetry.create = async (data) => {
    const record = new Telemetry(data);
    await record.validate();
    return record;
  };

  t.after(() => {
    Telemetry.create = originalCreate;
  });

  const result = await saveTelemetry({
    deviceId: "device-001",
    sensorId: "sensor-001",
    timestamp: new Date(),
    metric: "temperature",
    value: 25.5,
    unit: "C"
  });

  assert.equal(result.deviceId, "device-001");
  assert.equal(result.sensorId, "sensor-001");
});

// Test 2: Reject invalid telemetry.
test("should reject invalid telemetry through the service", async (t) => {
  const originalCreate = Telemetry.create;

  Telemetry.create = async (data) => {
    const record = new Telemetry(data);
    await record.validate();
    return record;
  };

  t.after(() => {
    Telemetry.create = originalCreate;
  });

  await assert.rejects(() =>
    saveTelemetry({
      deviceId: "device-001",
      timestamp: new Date(),
      metric: "temperature",
      value: 25.5,
      unit: "C"
    })
  );
});

// Test 3: Retrieve telemetry for a device.
test("should retrieve telemetry for a device", async (t) => {
  const sampleRecords = [
    { deviceId: "device-001", value: 25.5 }
  ];

  mockFind(
    t,
    { deviceId: "device-001" },
    { timestamp: -1 },
    sampleRecords
  );

  const result = await getTelemetryByDevice("device-001");

  assert.deepEqual(result, sampleRecords);
});

// Test 4: Reject invalid device ID.
test("should reject an invalid deviceId", async () => {
  await assert.rejects(
    () => getTelemetryByDevice(""),
    /valid deviceId is required/
  );
});

// Test 5: Filter telemetry by start and end dates.
test("should filter telemetry by timestamp range", async (t) => {
  const startDate = new Date("2026-01-01T00:00:00.000Z");
  const endDate = new Date("2026-01-31T23:59:59.000Z");

  const sampleRecords = [
    { deviceId: "device-001", timestamp: startDate }
  ];

  mockFind(
    t,
    {
      deviceId: "device-001",
      timestamp: {
        $gte: startDate,
        $lte: endDate
      }
    },
    { timestamp: -1 },
    sampleRecords
  );

  const result = await getTelemetryByDevice("device-001", {
    startDate,
    endDate
  });

  assert.deepEqual(result, sampleRecords);
});

// Test 6: Support from and to date aliases.
test("should support from and to timestamp aliases", async (t) => {
  const from = new Date("2026-01-01");
  const to = new Date("2026-01-31");

  mockFind(
    t,
    {
      deviceId: "device-001",
      timestamp: {
        $gte: from,
        $lte: to
      }
    },
    { timestamp: -1 }
  );

  const result = await getTelemetryByDevice("device-001", {
    from,
    to
  });

  assert.deepEqual(result, []);
});

// Test 7: Filter telemetry by metric.
test("should filter telemetry by metric", async (t) => {
  const sampleRecords = [
    { deviceId: "device-001", metric: "temperature", value: 25.5 }
  ];

  mockFind(
    t,
    {
      deviceId: "device-001",
      metric: "temperature"
    },
    { timestamp: -1 },
    sampleRecords
  );

  const result = await getTelemetryByDevice("device-001", {
    metric: "temperature"
  });

  assert.deepEqual(result, sampleRecords);
});

// Test 8: Apply device, date, and metric filters together.
test("should apply multiple telemetry filters together", async (t) => {
  const startDate = new Date("2026-02-01");
  const endDate = new Date("2026-02-28");

  mockFind(
    t,
    {
      deviceId: "device-002",
      timestamp: {
        $gte: startDate,
        $lte: endDate
      },
      metric: "humidity"
    },
    { timestamp: -1 }
  );

  const result = await getTelemetryByDevice("device-002", {
    startDate,
    endDate,
    metric: "humidity"
  });

  assert.deepEqual(result, []);
});

// Test 9: Support ascending timestamp sorting.
test("should sort telemetry in ascending order when requested", async (t) => {
  mockFind(
    t,
    { deviceId: "device-001" },
    { timestamp: 1 }
  );

  const result = await getTelemetryByDevice("device-001", {
    sort: "asc"
  });

  assert.deepEqual(result, []);
});

// Test 10: Return an empty array when no records match.
test("should return an empty array when no telemetry is found", async (t) => {
  mockFind(
    t,
    { deviceId: "device-999" },
    { timestamp: -1 },
    []
  );

  const result = await getTelemetryByDevice("device-999");

  assert.deepEqual(result, []);
  assert.equal(result.length, 0);
});

// Test 11: Reject invalid timestamp.
test("should reject an invalid start date", async () => {
  await assert.rejects(
    () => getTelemetryByDevice("device-001", {
      startDate: "invalid-date"
    }),
    /valid startDate is required/
  );
});

// Test 12: Reject reversed date range.
test("should reject start date later than end date", async () => {
  await assert.rejects(
    () => getTelemetryByDevice("device-001", {
      startDate: "2026-03-31",
      endDate: "2026-03-01"
    }),
    /startDate cannot be later than endDate/
  );
});

// Test 13: Reject invalid metric.
test("should reject an empty metric filter", async () => {
  await assert.rejects(
    () => getTelemetryByDevice("device-001", {
      metric: " "
    }),
    /valid metric is required/
  );
});

// Test 14: Reject invalid sorting option.
test("should reject an invalid sort option", async () => {
  await assert.rejects(
    () => getTelemetryByDevice("device-001", {
      sort: "random"
    }),
    /sort must be either asc or desc/
  );
});
