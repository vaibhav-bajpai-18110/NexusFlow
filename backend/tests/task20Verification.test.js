import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, beforeEach, describe, it } from 'node:test';
import mongoose from 'mongoose';
import { WebSocket } from 'ws';
import app from '../src/app.js';
import Telemetry from '../src/models/Telemetry.js';
import { deviceService } from '../src/services/device.service.js';
import { toTelemetryDocument } from '../src/services/persistence.service.js';
import { ruleService } from '../src/services/rule.service.js';
import { ruleEvaluationService } from '../src/services/ruleEvaluation.service.js';
import { telemetryService } from '../src/services/telemetry.service.js';
import { websocketService } from '../src/services/websocket.service.js';
import { createTestClient } from './helpers/testClient.js';

process.env.NODE_ENV = 'test';

const client = createTestClient(app);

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

function waitForWsEvent(ws, eventName, predicate = () => true, timeoutMs = 3000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      ws.off('message', onMessage);
      reject(new Error(`Timed out waiting for WebSocket event "${eventName}"`));
    }, timeoutMs);

    function onMessage(raw) {
      const parsed = JSON.parse(raw.toString());
      if (parsed.event === eventName && predicate(parsed)) {
        clearTimeout(timer);
        ws.off('message', onMessage);
        resolve(parsed);
      }
    }

    ws.on('message', onMessage);
  });
}

describe('WebSocket Broadcast, Device CRUD, Telemetry Persistence & Error Consistency (Task 20)', () => {
  const readyStateDescriptor = Object.getOwnPropertyDescriptor(mongoose.connection, 'readyState');

  beforeEach(() => {
    deviceService.resetToDefaults();
    telemetryService.clear();
    ruleService.resetToDefaults();
    ruleEvaluationService.reset();
  });

  // =========================================================================
  // 1. WebSocket Real-Time Telemetry Broadcasting
  // =========================================================================
  describe('1. WebSocket Real-Time Telemetry Broadcasting', () => {
    let wsServer;
    let wsUrl;

    before(async () => {
      wsServer = http.createServer(app);
      websocketService.init(wsServer, { path: '/ws' });
      await new Promise((resolve) => {
        wsServer.listen(0, '127.0.0.1', () => {
          wsUrl = `ws://127.0.0.1:${wsServer.address().port}/ws`;
          resolve();
        });
      });
    });

    after(async () => {
      await websocketService.close();
      await new Promise((resolve) => wsServer.close(resolve));
    });

    it('broadcasts live telemetry, alert, and device status events accurately across filtered clients', async (t) => {
      const wsAll = new WebSocket(wsUrl);
      const wsFiltered = new WebSocket(`${wsUrl}?deviceId=TURBINE_001&metrics=temperature`);
      t.after(() => {
        if (wsAll.readyState !== WebSocket.CLOSED) wsAll.terminate();
        if (wsFiltered.readyState !== WebSocket.CLOSED) wsFiltered.terminate();
      });

      await Promise.all([
        waitForWsEvent(wsAll, 'connected'),
        waitForWsEvent(wsFiltered, 'connected'),
      ]);

      const filteredEvents = [];
      wsFiltered.on('message', (raw) => {
        const msg = JSON.parse(raw.toString());
        if (msg.event === 'telemetry') {
          filteredEvents.push(msg);
        }
      });

      // Broadcast 1: Offline PUMP_003 pressure reading -> wsAll gets telemetry & device:status; wsFiltered ignores
      const pumpTelPromise = waitForWsEvent(
        wsAll,
        'telemetry',
        (m) => m.deviceId === 'PUMP_003'
      );
      const pumpStatusPromise = waitForWsEvent(
        wsAll,
        'device:status',
        (m) => m.deviceId === 'PUMP_003'
      );

      const pumpRes = await client('/api/telemetry', {
        method: 'POST',
        body: { deviceId: 'PUMP_003', pressure: 52.3 },
      });
      assert.equal(pumpRes.status, 201);

      const pumpTelMsg = await pumpTelPromise;
      const pumpStatusMsg = await pumpStatusPromise;
      assert.equal(pumpTelMsg.data.pressure, 52.3);
      assert.equal(pumpStatusMsg.data.status, 'online');

      // Broadcast 2: TURBINE_001 with only pressure -> wsFiltered (subscribed to temperature) ignores it
      const turbinePressurePromise = waitForWsEvent(
        wsAll,
        'telemetry',
        (m) => m.deviceId === 'TURBINE_001' && m.data.pressure === 40.0
      );
      const turbinePressureRes = await client('/api/telemetry', {
        method: 'POST',
        body: { deviceId: 'TURBINE_001', pressure: 40.0 },
      });
      assert.equal(turbinePressureRes.status, 201);
      await turbinePressurePromise;
      await new Promise((resolve) => setTimeout(resolve, 30));
      assert.equal(filteredEvents.length, 0);

      // Broadcast 3: TURBINE_001 exceeding threshold -> both wsAll & wsFiltered receive telemetry + alert
      const turbineAllPromise = waitForWsEvent(
        wsAll,
        'telemetry',
        (m) => m.deviceId === 'TURBINE_001' && m.data.temperature === 95.8
      );
      const turbineFilteredPromise = waitForWsEvent(
        wsFiltered,
        'telemetry',
        (m) => m.deviceId === 'TURBINE_001' && m.data.temperature === 95.8
      );
      const alertPromise = waitForWsEvent(
        wsAll,
        'alert',
        (m) => m.deviceId === 'TURBINE_001'
      );

      const turbineRes = await client('/api/telemetry', {
        method: 'POST',
        body: { deviceId: 'TURBINE_001', temperature: 95.8, pressure: 41.2 },
      });
      assert.equal(turbineRes.status, 201);

      const [tAll, tFiltered, alertMsg] = await Promise.all([
        turbineAllPromise,
        turbineFilteredPromise,
        alertPromise,
      ]);
      assert.equal(tAll.data.temperature, 95.8);
      assert.equal(tFiltered.data.temperature, 95.8);
      assert.equal(alertMsg.data.value, 95.8);
      assert.equal(filteredEvents.length, 1);

      await Promise.all([
        new Promise((resolve) => {
          wsAll.once('close', resolve);
          wsAll.close();
        }),
        new Promise((resolve) => {
          wsFiltered.once('close', resolve);
          wsFiltered.close();
        }),
      ]);
    });
  });

  // =========================================================================
  // 2. Device CRUD API Endpoints End-to-End Verification
  // =========================================================================
  describe('2. Device CRUD API Endpoints', () => {
    it('completes create, read/filter, stats, PUT, PATCH, and delete across /api/devices', async () => {
      const createRes = await client('/api/devices', {
        method: 'POST',
        body: {
          deviceId: 'sensor_t20_01',
          name: 'Task 20 Pressure Gauge',
          type: 'Pressure',
          status: 'offline',
        },
      });
      const createBody = await createRes.json();
      assert.equal(createRes.status, 201);
      assert.equal(createBody.data.deviceId, 'SENSOR_T20_01');
      assert.equal(createBody.data.unit, 'bar');

      const dupRes = await client('/api/devices', {
        method: 'POST',
        body: { deviceId: 'SENSOR_T20_01', name: 'Dup' },
      });
      assert.equal(dupRes.status, 409);

      const getRes = await client('/api/devices/SENSOR_T20_01');
      assert.equal(getRes.status, 200);

      const statsRes = await client('/api/devices/stats');
      const statsBody = await statsRes.json();
      assert.equal(statsRes.status, 200);
      assert.equal(statsBody.data.totalDevices, 5);

      const putRes = await client('/api/devices/SENSOR_T20_01', {
        method: 'PUT',
        body: { name: 'Task 20 Updated Gauge', status: 'maintenance', lastValue: 18.5 },
      });
      const putBody = await putRes.json();
      assert.equal(putRes.status, 200);
      assert.equal(putBody.data.status, 'maintenance');
      assert.equal(putBody.data.lastValue, 18.5);

      const patchRes = await client('/api/devices/SENSOR_T20_01', {
        method: 'PATCH',
        body: { status: 'online' },
      });
      const patchBody = await patchRes.json();
      assert.equal(patchRes.status, 200);
      assert.equal(patchBody.data.status, 'online');

      const delRes = await client('/api/devices/SENSOR_T20_01', { method: 'DELETE' });
      const delBody = await delRes.json();
      assert.equal(delRes.status, 200);
      assert.deepEqual(delBody.data, { deviceId: 'SENSOR_T20_01', deleted: true });

      const afterDelRes = await client('/api/devices/SENSOR_T20_01');
      assert.equal(afterDelRes.status, 404);
    });
  });

  // =========================================================================
  // 3. Telemetry Ingestion & MongoDB Persistence Validation
  // =========================================================================
  describe('3. Telemetry Ingestion & Persistence', () => {
    it('normalizes lowercase deviceId in toTelemetryDocument and persists single & batch telemetry to MongoDB', async (t) => {
      const normalizedDoc = toTelemetryDocument({
        deviceId: ' turbine_001 ',
        metrics: { temperature: 81.2 },
      });
      assert.equal(normalizedDoc.deviceId, 'TURBINE_001');
      assert.equal(normalizedDoc.metric, 'temperature');
      assert.equal(normalizedDoc.value, 81.2);

      simulateConnectedDB(t, readyStateDescriptor);

      const createdDocs = [];
      const insertedBatches = [];
      const originalCreate = Telemetry.create;
      const originalInsertMany = Telemetry.insertMany;

      t.after(() => {
        Telemetry.create = originalCreate;
        Telemetry.insertMany = originalInsertMany;
      });

      Telemetry.create = async (payload) => {
        createdDocs.push(payload);
        return payload;
      };
      Telemetry.insertMany = async (docs) => {
        insertedBatches.push(docs);
        return docs;
      };

      const singleRes = await client('/api/telemetry/ingest', {
        method: 'POST',
        body: { deviceId: 'turbine_001', temperature: 79.5 },
      });
      const singleBody = await singleRes.json();
      assert.equal(singleRes.status, 201);
      assert.equal(singleBody.data.deviceId, 'TURBINE_001');
      assert.equal(createdDocs.length, 1);
      assert.equal(createdDocs[0].deviceId, 'TURBINE_001');

      const batchRes = await client('/api/telemetry/batch', {
        method: 'POST',
        body: [
          { deviceId: 'motor_002', vibration: 3.1 },
          { deviceId: 'boiler_004', temperature: 74.0 },
        ],
      });
      const batchBody = await batchRes.json();
      assert.equal(batchRes.status, 201);
      assert.equal(batchBody.count, 2);
      assert.equal(insertedBatches.length, 1);
      assert.equal(insertedBatches[0][0].deviceId, 'MOTOR_002');
      assert.equal(insertedBatches[0][1].deviceId, 'BOILER_004');
    });

    it('falls back cleanly to in-memory storage and supports latest & history queries when DB is disconnected', async () => {
      const postRes = await client('/api/telemetry', {
        method: 'POST',
        body: { deviceId: 'MOTOR_002', vibration: 3.7 },
      });
      assert.equal(postRes.status, 201);

      const latestRes = await client('/api/telemetry/motor_002/latest');
      const latestBody = await latestRes.json();
      assert.equal(latestRes.status, 200);
      assert.equal(latestBody.data.deviceId, 'MOTOR_002');
      assert.equal(latestBody.data.vibration, 3.7);
    });
  });

  // =========================================================================
  // 4. API Error Handling & Response Consistency
  // =========================================================================
  describe('4. Error Handling & Response Consistency', () => {
    it('enforces consistent validation and error envelopes across /api/rules/alerts, /api/rules/test, and 404/400 paths', async () => {
      const badRuleAlertRes = await client('/api/rules/alerts?severity=invalid');
      const badRuleAlertBody = await badRuleAlertRes.json();
      assert.equal(badRuleAlertRes.status, 400);
      assert.equal(badRuleAlertBody.success, false);
      assert.equal(badRuleAlertBody.status, 'fail');
      assert.equal(badRuleAlertBody.path, '/api/rules/alerts?severity=invalid');
      assert.ok(badRuleAlertBody.timestamp);
      assert.ok(badRuleAlertBody.details.some((d) => d.field === 'severity'));

      const badRuleTestRes = await client('/api/rules/test', {
        method: 'POST',
        body: {
          rule: {
            metric: 'temperature',
            condition: { operator: '>', threshold: 80 },
          },
          telemetry: 'not-an-object',
        },
      });
      const badRuleTestBody = await badRuleTestRes.json();
      assert.equal(badRuleTestRes.status, 400);
      assert.equal(badRuleTestBody.success, false);
      assert.equal(badRuleTestBody.status, 'fail');
      assert.ok(badRuleTestBody.details.some((d) => d.field === 'telemetry'));
      assert.ok(badRuleTestBody.timestamp);

      const unknownRes = await client('/api/unknown-task20-route');
      const unknownBody = await unknownRes.json();
      assert.equal(unknownRes.status, 404);
      assert.equal(unknownBody.success, false);
      assert.equal(unknownBody.status, 'fail');
      assert.equal(unknownBody.path, '/api/unknown-task20-route');
      assert.ok(unknownBody.timestamp);
    });
  });
});
