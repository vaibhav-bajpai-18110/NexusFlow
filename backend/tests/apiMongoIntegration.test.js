import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import mongoose from 'mongoose';
import app from '../src/app.js';
import Device from '../src/models/Device.js';
import Rule from '../src/models/Rule.js';
import Telemetry from '../src/models/Telemetry.js';
import { deviceService } from '../src/services/device.service.js';
import { ruleService } from '../src/services/rule.service.js';
import { ruleEvaluationService } from '../src/services/ruleEvaluation.service.js';
import { telemetryService } from '../src/services/telemetry.service.js';
import { createTestClient } from './helpers/testClient.js';

process.env.NODE_ENV = 'test';

const client = createTestClient(app);

/**
 * Helper to temporarily simulate an active MongoDB connection (readyState = 1)
 * with mocked Mongoose model operations so API-to-MongoDB wiring can be verified
 * reliably without external mongod dependencies.
 */
function simulateConnectedDB(t, originalReadyStateDescriptor) {
  Object.defineProperty(mongoose.connection, 'readyState', {
    configurable: true,
    get: () => 1,
  });

  t.after(() => {
    if (originalReadyStateDescriptor) {
      Object.defineProperty(mongoose.connection, 'readyState', originalReadyStateDescriptor);
    } else {
      Object.defineProperty(mongoose.connection, 'readyState', {
        configurable: true,
        value: 0,
        writable: true,
      });
    }
  });
}

describe('Device & Telemetry MongoDB Integration & Error Handling (Task 13)', () => {
  const readyStateDescriptor = Object.getOwnPropertyDescriptor(mongoose.connection, 'readyState');

  beforeEach(() => {
    deviceService.resetToDefaults();
    telemetryService.clear();
    ruleService.resetToDefaults();
    ruleEvaluationService.reset();
  });

  describe('1. MongoDB-Connected Device Registration & CRUD APIs', () => {
    it('registers device via POST /api/devices directly into MongoDB Device model', async (t) => {
      simulateConnectedDB(t, readyStateDescriptor);

      const originalFindOne = Device.findOne;
      const originalCreate = Device.create;
      let createdPayload = null;

      Device.findOne = () => ({
        lean: async () => null,
      });
      Device.create = async (data) => {
        createdPayload = data;
        return {
          ...data,
          createdAt: new Date('2026-12-01T10:00:00.000Z'),
          updatedAt: new Date('2026-12-01T10:00:00.000Z'),
        };
      };

      t.after(() => {
        Device.findOne = originalFindOne;
        Device.create = originalCreate;
      });

      const res = await client('/api/devices', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          deviceId: 'CHILLER_99',
          name: 'Chiller Unit 99',
          type: 'Temperature',
          location: 'Plant Wing B',
        }),
      });

      const body = await res.json();

      assert.equal(res.status, 201);
      assert.equal(body.success, true);
      assert.equal(body.data.deviceId, 'CHILLER_99');
      assert.equal(body.data.unit, '°C');
      assert.ok(createdPayload);
      assert.equal(createdPayload.deviceId, 'CHILLER_99');
      assert.equal(createdPayload.deviceType, 'Temperature');
    });

    it('retrieves devices and device stats from MongoDB Device model safely (including special search chars)', async (t) => {
      simulateConnectedDB(t, readyStateDescriptor);

      const originalFind = Device.find;
      const sampleDocs = [
        {
          deviceId: 'TURBINE_001',
          name: 'Turbine [1]',
          deviceType: 'Temperature',
          unit: '°C',
          status: 'online',
          lastValue: 79,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      ];

      Device.find = () => ({
        sort: () => ({
          lean: async () => sampleDocs,
        }),
      });

      t.after(() => {
        Device.find = originalFind;
      });

      const searchRes = await client('/api/devices?search=Turbine%20[1](');
      const searchBody = await searchRes.json();
      assert.equal(searchRes.status, 200);
      assert.equal(searchBody.count, 1);
      assert.equal(searchBody.data[0].deviceId, 'TURBINE_001');

      const statsRes = await client('/api/devices/stats');
      const statsBody = await statsRes.json();
      assert.equal(statsRes.status, 200);
      assert.equal(statsBody.data.totalDevices, 1);
      assert.equal(statsBody.data.devicesOnline, 1);
    });
  });

  describe('2. MongoDB-Connected Telemetry Ingestion, History, Latest & Stats APIs', () => {
    it('ingests single telemetry via POST /api/telemetry into MongoDB Telemetry model', async (t) => {
      simulateConnectedDB(t, readyStateDescriptor);

      const originalTelemetryCreate = Telemetry.create;
      let persistedDoc = null;

      Telemetry.create = async (data) => {
        persistedDoc = data;
        return {
          ...data,
          _id: '507f1f77bcf86cd799439011',
        };
      };

      t.after(() => {
        Telemetry.create = originalTelemetryCreate;
      });

      const res = await client('/api/telemetry', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          deviceId: 'TURBINE_001',
          sensorId: 'sensor-temp-01',
          metric: 'temperature',
          value: 84.6,
          unit: '°C',
          timestamp: '2026-12-01T10:15:00.000Z',
        }),
      });

      const body = await res.json();

      assert.equal(res.status, 201);
      assert.equal(body.success, true);
      assert.equal(body.data.deviceId, 'TURBINE_001');
      assert.equal(body.data.temperature, 84.6);
      assert.ok(persistedDoc);
      assert.equal(persistedDoc.deviceId, 'TURBINE_001');
      assert.equal(persistedDoc.metric, 'temperature');
      assert.equal(persistedDoc.value, 84.6);
    });

    it('ingests batch telemetry via POST /api/telemetry/batch using Telemetry.insertMany', async (t) => {
      simulateConnectedDB(t, readyStateDescriptor);

      const originalInsertMany = Telemetry.insertMany;
      let insertedCount = 0;

      Telemetry.insertMany = async (docs) => {
        insertedCount = docs.length;
        return docs;
      };

      t.after(() => {
        Telemetry.insertMany = originalInsertMany;
      });

      const res = await client('/api/telemetry/batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify([
          { deviceId: 'TURBINE_001', temperature: 81.2 },
          { deviceId: 'MOTOR_002', vibration: 1.9 },
        ]),
      });

      const body = await res.json();

      assert.equal(res.status, 201);
      assert.equal(body.count, 2);
      assert.equal(insertedCount, 2);
    });

    it('retrieves telemetry history, latest snapshot, and stats from MongoDB models', async (t) => {
      simulateConnectedDB(t, readyStateDescriptor);

      const originalDeviceFindOne = Device.findOne;
      const originalTelemetryFind = Telemetry.find;
      const originalTelemetryCount = Telemetry.countDocuments;
      const originalTelemetryFindOne = Telemetry.findOne;
      const originalTelemetryDistinct = Telemetry.distinct;

      Device.findOne = () => ({
        lean: async () => ({
          deviceId: 'TURBINE_001',
          name: 'Turbine 01',
          deviceType: 'Temperature',
          status: 'online',
        }),
      });

      const mockHistoryDocs = [
        {
          deviceId: 'TURBINE_001',
          timestamp: new Date('2026-12-01T10:20:00.000Z'),
          metric: 'temperature',
          value: 88.0,
          metrics: { temperature: 88.0 },
          receivedAt: new Date('2026-12-01T10:20:01.000Z'),
        },
        {
          deviceId: 'TURBINE_001',
          timestamp: new Date('2026-12-01T10:10:00.000Z'),
          metric: 'temperature',
          value: 82.0,
          metrics: { temperature: 82.0 },
          receivedAt: new Date('2026-12-01T10:10:01.000Z'),
        },
      ];

      Telemetry.find = () => ({
        sort: () => ({
          skip: () => ({
            limit: () => ({
              lean: async () => mockHistoryDocs,
            }),
          }),
        }),
      });
      Telemetry.countDocuments = async () => 2;
      Telemetry.findOne = () => ({
        sort: () => ({
          lean: async () => mockHistoryDocs[0],
        }),
      });
      Telemetry.distinct = async () => ['TURBINE_001'];

      t.after(() => {
        Device.findOne = originalDeviceFindOne;
        Telemetry.find = originalTelemetryFind;
        Telemetry.countDocuments = originalTelemetryCount;
        Telemetry.findOne = originalTelemetryFindOne;
        Telemetry.distinct = originalTelemetryDistinct;
      });

      const historyRes = await client('/api/telemetry/history?deviceId=TURBINE_001&sort=desc&limit=10');
      const historyBody = await historyRes.json();
      assert.equal(historyRes.status, 200);
      assert.equal(historyBody.count, 2);
      assert.equal(historyBody.pagination.total, 2);
      assert.equal(historyBody.data[0].temperature, 88.0);

      const latestRes = await client('/api/telemetry/TURBINE_001/latest');
      const latestBody = await latestRes.json();
      assert.equal(latestRes.status, 200);
      assert.equal(latestBody.data.temperature, 88.0);

      const statsRes = await client('/api/telemetry/stats');
      const statsBody = await statsRes.json();
      assert.equal(statsRes.status, 200);
      assert.equal(statsBody.data.totalPersistedRecords, 2);
    });
  });

  describe('3. Comprehensive API Error Handling Verification', () => {
    it('returns 400 Invalid JSON payload on malformed JSON request body', async () => {
      const res = await client('/api/telemetry', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{ invalid-json: ',
      });

      const body = await res.json();
      assert.equal(res.status, 400);
      assert.equal(body.success, false);
      assert.equal(body.status, 'fail');
      assert.equal(body.message, 'Invalid JSON payload');
    });

    it('returns 404 for unknown API endpoint', async () => {
      const res = await client('/api/unknown-endpoint-xyz');
      const body = await res.json();

      assert.equal(res.status, 404);
      assert.equal(body.success, false);
      assert.equal(body.status, 'fail');
      assert.match(body.message, /Route not found/);
    });

    it('returns 503 Service Unavailable when MongoDB throws MongoNetworkError', async (t) => {
      simulateConnectedDB(t, readyStateDescriptor);

      const originalFindOne = Device.findOne;
      Device.findOne = () => ({
        lean: async () => {
          const err = new Error('Connection reset by peer');
          err.name = 'MongoNetworkError';
          throw err;
        },
      });

      t.after(() => {
        Device.findOne = originalFindOne;
      });

      const res = await client('/api/devices/TURBINE_001');
      const body = await res.json();

      assert.equal(res.status, 503);
      assert.equal(body.success, false);
      assert.equal(body.status, 'error');
      assert.equal(body.message, 'Database service temporarily unavailable');
    });

    it('returns 409 Conflict when Mongoose raises duplicate key error code 11000', async (t) => {
      simulateConnectedDB(t, readyStateDescriptor);

      const originalFindOne = Device.findOne;
      const originalCreate = Device.create;

      Device.findOne = () => ({ lean: async () => null });
      Device.create = async () => {
        const err = new Error('E11000 duplicate key error');
        err.code = 11000;
        err.keyValue = { deviceId: 'DUP_DEV_01' };
        throw err;
      };

      t.after(() => {
        Device.findOne = originalFindOne;
        Device.create = originalCreate;
      });

      const res = await client('/api/devices', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deviceId: 'DUP_DEV_01', name: 'Duplicate Device' }),
      });
      const body = await res.json();

      assert.equal(res.status, 409);
      assert.equal(body.success, false);
      assert.match(body.message, /Duplicate value 'DUP_DEV_01'/);
    });
  });

  describe('4. MongoDB-Connected Rule CRUD API Integration (Task 16)', () => {
    it('creates, retrieves, updates, and deletes rules via MongoDB Rule model', async (t) => {
      simulateConnectedDB(t, readyStateDescriptor);

      const originalRuleFindOne = Rule.findOne;
      const originalRuleCreate = Rule.create;
      const originalRuleFind = Rule.find;
      const originalRuleFindOneAndUpdate = Rule.findOneAndUpdate;
      const originalRuleDeleteOne = Rule.deleteOne;

      const stored = new Map();

      Rule.findOne = (query) => ({
        lean: async () => stored.get(query.ruleId) || null,
      });
      Rule.create = async (data) => {
        const doc = { ...data, createdAt: new Date(), updatedAt: new Date() };
        stored.set(data.ruleId, doc);
        return doc;
      };
      Rule.find = () => ({
        sort: () => ({
          lean: async () => Array.from(stored.values()),
        }),
      });
      Rule.findOneAndUpdate = (query, update) => ({
        lean: async () => {
          const existing = stored.get(query.ruleId);
          if (!existing) return null;
          const updated = { ...existing, ...update.$set, updatedAt: new Date() };
          stored.set(query.ruleId, updated);
          return updated;
        },
      });
      Rule.deleteOne = async (query) => {
        const existed = stored.delete(query.ruleId);
        return { deletedCount: existed ? 1 : 0 };
      };

      t.after(() => {
        Rule.findOne = originalRuleFindOne;
        Rule.create = originalRuleCreate;
        Rule.find = originalRuleFind;
        Rule.findOneAndUpdate = originalRuleFindOneAndUpdate;
        Rule.deleteOne = originalRuleDeleteOne;
      });

      const createRes = await client('/api/rules', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ruleId: 'RULE_MONGO_01',
          name: 'Mongo Vibration Alert',
          deviceId: 'MOTOR_002',
          metric: 'vibration',
          condition: { operator: '>=', threshold: 3.5 },
        }),
      });
      assert.equal(createRes.status, 201);

      const listRes = await client('/api/rules');
      const listBody = await listRes.json();
      assert.equal(listRes.status, 200);
      assert.ok(listBody.data.some((r) => r.ruleId === 'RULE_MONGO_01'));

      const updateRes = await client('/api/rules/RULE_MONGO_01', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ condition: { threshold: 4.0 } }),
      });
      const updateBody = await updateRes.json();
      assert.equal(updateRes.status, 200);
      assert.equal(updateBody.data.condition.threshold, 4.0);

      const delRes = await client('/api/rules/RULE_MONGO_01', { method: 'DELETE' });
      assert.equal(delRes.status, 200);
    });
  });
});
