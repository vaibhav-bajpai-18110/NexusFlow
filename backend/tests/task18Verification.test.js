import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, beforeEach, describe, it } from 'node:test';
import { WebSocket } from 'ws';
import app from '../src/app.js';
import { deviceService } from '../src/services/device.service.js';
import { toDeviceDocument } from '../src/services/persistence.service.js';
import { ruleService } from '../src/services/rule.service.js';
import { ruleEvaluationService } from '../src/services/ruleEvaluation.service.js';
import { telemetryService } from '../src/services/telemetry.service.js';
import { websocketService } from '../src/services/websocket.service.js';
import { createTestClient } from './helpers/testClient.js';

process.env.NODE_ENV = 'test';

const client = createTestClient(app);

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

describe('REST APIs, WebSocket Broadcasts, Device CRUD & Error Handling (Task 18)', () => {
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

  beforeEach(() => {
    deviceService.resetToDefaults();
    telemetryService.clear();
    ruleService.resetToDefaults();
    ruleEvaluationService.reset();
  });

  // =========================================================================
  // 1. REST API Discovery & Core Endpoint Smoke Verification
  // =========================================================================
  describe('1. REST API Discovery & Endpoint Verification', () => {
    it('serves GET /api discovery index listing all core resource routes and WebSocket path', async () => {
      const res = await client('/api');
      const body = await res.json();

      assert.equal(res.status, 200);
      assert.equal(body.success, true);
      assert.equal(body.status, 'ok');
      assert.equal(body.service, 'NexusFlow API');
      assert.equal(body.endpoints.health, '/api/health');
      assert.equal(body.endpoints.devices, '/api/devices');
      assert.equal(body.endpoints.telemetry, '/api/telemetry');
      assert.equal(body.endpoints.rules, '/api/rules');
      assert.equal(body.endpoints.alerts, '/api/alerts');
      assert.equal(body.endpoints.websocket, '/ws');
      assert.ok(body.timestamp);
    });

    it('responds cleanly across /api/health, /api/devices, /api/telemetry/latest, /api/rules, and /api/alerts', async () => {
      const routes = [
        '/api/health',
        '/api/devices',
        '/api/devices/stats',
        '/api/telemetry/latest',
        '/api/rules',
        '/api/alerts',
      ];

      for (const route of routes) {
        const res = await client(route);
        const body = await res.json();
        assert.equal(res.status, 200, `Expected HTTP 200 for ${route}`);
        assert.equal(body.success, true, `Expected success: true for ${route}`);
      }
    });
  });

  // =========================================================================
  // 2. Full Device CRUD Lifecycle & Mongoose Document Normalization
  // =========================================================================
  describe('2. Device CRUD Operations & Normalization', () => {
    it('completes create, read, PUT/PATCH lastValue update, and delete lifecycle cleanly', async () => {
      // Create device with uppercase status & whitespace-padded fields
      const createRes = await client('/api/devices', {
        method: 'POST',
        body: {
          deviceId: 'sensor_t18_01',
          name: '  Task 18 Thermal Sensor  ',
          type: '  Temperature  ',
          status: 'ONLINE',
          lastValue: 42.5,
          unit: '  C  ',
          description: '  Edge verification probe  ',
        },
      });
      const createBody = await createRes.json();

      assert.equal(createRes.status, 201);
      assert.equal(createBody.success, true);
      assert.equal(createBody.data.deviceId, 'SENSOR_T18_01');
      assert.equal(createBody.data.status, 'online');
      assert.equal(createBody.data.type, 'Temperature');
      assert.equal(createBody.data.lastValue, 42.5);

      // Verify Mongoose conversion helper normalizes status & trims strings
      const doc = toDeviceDocument({
        ...createBody.data,
        status: '  ONLINE  ',
      });
      assert.equal(doc.status, 'online');
      assert.equal(doc.name, 'Task 18 Thermal Sensor');
      assert.equal(doc.deviceType, 'Temperature');
      assert.equal(doc.unit, 'C');

      // Read single device & verify presence in filtered online list
      const getOneRes = await client('/api/devices/SENSOR_T18_01');
      const getOneBody = await getOneRes.json();
      assert.equal(getOneRes.status, 200);
      assert.equal(getOneBody.data.deviceId, 'SENSOR_T18_01');

      const listRes = await client('/api/devices?status=online');
      const listBody = await listRes.json();
      assert.equal(listRes.status, 200);
      assert.ok(listBody.data.some((d) => d.deviceId === 'SENSOR_T18_01'));

      // PUT update modifying lastValue and status
      const putRes = await client('/api/devices/SENSOR_T18_01', {
        method: 'PUT',
        body: {
          status: 'maintenance',
          lastValue: 55.25,
        },
      });
      const putBody = await putRes.json();
      assert.equal(putRes.status, 200);
      assert.equal(putBody.data.status, 'maintenance');
      assert.equal(putBody.data.lastValue, 55.25);

      // PATCH update modifying lastValue
      const patchRes = await client('/api/devices/SENSOR_T18_01', {
        method: 'PATCH',
        body: {
          status: 'online',
          lastValue: 61.75,
        },
      });
      const patchBody = await patchRes.json();
      assert.equal(patchRes.status, 200);
      assert.equal(patchBody.data.status, 'online');
      assert.equal(patchBody.data.lastValue, 61.75);

      // Reject non-numeric lastValue on PATCH/PUT
      const invalidUpdateRes = await client('/api/devices/SENSOR_T18_01', {
        method: 'PATCH',
        body: { lastValue: 'bad' },
      });
      const invalidUpdateBody = await invalidUpdateRes.json();
      assert.equal(invalidUpdateRes.status, 400);
      assert.equal(invalidUpdateBody.success, false);
      assert.ok(
        invalidUpdateBody.details.some((issue) => issue.field === 'lastValue')
      );

      // DELETE verifies structured response payload & subsequent 404
      const deleteRes = await client('/api/devices/SENSOR_T18_01', {
        method: 'DELETE',
      });
      const deleteBody = await deleteRes.json();
      assert.equal(deleteRes.status, 200);
      assert.equal(deleteBody.success, true);
      assert.deepEqual(deleteBody.data, {
        deviceId: 'SENSOR_T18_01',
        deleted: true,
      });

      const afterDeleteRes = await client('/api/devices/SENSOR_T18_01');
      assert.equal(afterDeleteRes.status, 404);
    });
  });

  // =========================================================================
  // 3. Real-Time WebSocket Broadcast Verification
  // =========================================================================
  describe('3. Real-Time WebSocket Broadcasting', () => {
    it('broadcasts device:status, telemetry, alert, and device:deleted events over /ws', async () => {
      const ws = new WebSocket(wsUrl);
      await new Promise((resolve, reject) => {
        ws.on('open', resolve);
        ws.on('error', reject);
      });

      // 1) POST /api/devices -> device:status
      const createdPromise = waitForWsEvent(
        ws,
        'device:status',
        (msg) => msg.deviceId === 'WS_DEVICE_18'
      );
      const createRes = await client('/api/devices', {
        method: 'POST',
        body: {
          deviceId: 'WS_DEVICE_18',
          name: 'WS Broadcast Device',
          deviceType: 'sensor',
          status: 'online',
        },
      });
      assert.equal(createRes.status, 201);

      const createdEvent = await createdPromise;
      assert.equal(createdEvent.event, 'device:status');
      assert.equal(createdEvent.data.deviceId, 'WS_DEVICE_18');

      // 2) POST /api/telemetry -> telemetry + threshold-breach alert
      const telemetryPromise = waitForWsEvent(
        ws,
        'telemetry',
        (msg) => msg.deviceId === 'TURBINE_001'
      );
      const alertPromise = waitForWsEvent(
        ws,
        'alert',
        (msg) => msg.deviceId === 'TURBINE_001'
      );

      const telemetryRes = await client('/api/telemetry', {
        method: 'POST',
        body: {
          deviceId: 'TURBINE_001',
          temperature: 94.5,
          pressure: 44.2,
        },
      });
      assert.equal(telemetryRes.status, 201);

      const telemetryEvent = await telemetryPromise;
      assert.equal(telemetryEvent.data.temperature, 94.5);
      assert.equal(telemetryEvent.data.pressure, 44.2);

      const alertEvent = await alertPromise;
      assert.equal(alertEvent.data.deviceId, 'TURBINE_001');
      assert.equal(alertEvent.data.value, 94.5);

      // 3) DELETE /api/devices/:id -> device:deleted
      const deletedPromise = waitForWsEvent(
        ws,
        'device:deleted',
        (msg) => msg.deviceId === 'WS_DEVICE_18'
      );
      const deleteRes = await client('/api/devices/WS_DEVICE_18', {
        method: 'DELETE',
      });
      assert.equal(deleteRes.status, 200);

      const deletedEvent = await deletedPromise;
      assert.equal(deletedEvent.event, 'device:deleted');
      assert.equal(deletedEvent.data.deviceId, 'WS_DEVICE_18');

      ws.close();
    });
  });

  // =========================================================================
  // 4. Error Handling & Consistent Error Response Envelope
  // =========================================================================
  describe('4. Backend Error Handling & Structured Payloads', () => {
    it('returns path and timestamp on 404, 400 malformed JSON, and 400 validation errors', async () => {
      // 404 unknown route
      const notFoundRes = await client('/api/nonexistent-endpoint');
      const notFoundBody = await notFoundRes.json();
      assert.equal(notFoundRes.status, 404);
      assert.equal(notFoundBody.success, false);
      assert.equal(notFoundBody.status, 'fail');
      assert.equal(notFoundBody.path, '/api/nonexistent-endpoint');
      assert.ok(notFoundBody.timestamp);

      // 400 malformed JSON payload
      const badJsonRes = await client('/api/devices', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{"deviceId": "BROKEN"',
      });
      const badJsonBody = await badJsonRes.json();
      assert.equal(badJsonRes.status, 400);
      assert.equal(badJsonBody.success, false);
      assert.equal(badJsonBody.status, 'fail');
      assert.equal(badJsonBody.path, '/api/devices');
      assert.ok(badJsonBody.timestamp);

      // 400 validation failure
      const invalidDeviceRes = await client('/api/devices', {
        method: 'POST',
        body: { name: 'Missing Device ID', lastValue: 'NaN' },
      });
      const invalidDeviceBody = await invalidDeviceRes.json();
      assert.equal(invalidDeviceRes.status, 400);
      assert.equal(invalidDeviceBody.success, false);
      assert.equal(invalidDeviceBody.status, 'fail');
      assert.equal(invalidDeviceBody.path, '/api/devices');
      assert.ok(Array.isArray(invalidDeviceBody.details));
      assert.ok(invalidDeviceBody.timestamp);
    });
  });
});
