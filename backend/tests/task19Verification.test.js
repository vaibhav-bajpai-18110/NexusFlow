import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, beforeEach, describe, it } from 'node:test';
import mongoose from 'mongoose';
import { WebSocket } from 'ws';
import app from '../src/app.js';
import { connectDB } from '../src/config/db.js';
import Device from '../src/models/Device.js';
import Rule from '../src/models/Rule.js';
import Telemetry from '../src/models/Telemetry.js';
import { deviceService } from '../src/services/device.service.js';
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

describe('Validation, Duplicate Devices, MongoDB Failures & WS Reconnection (Task 19)', () => {
  const readyStateDescriptor = Object.getOwnPropertyDescriptor(mongoose.connection, 'readyState');

  beforeEach(() => {
    deviceService.resetToDefaults();
    telemetryService.clear();
    ruleService.resetToDefaults();
    ruleEvaluationService.reset();
  });

  // =========================================================================
  // 1. Improved API Request Validation
  // =========================================================================
  describe('1. Improved API Request Validation', () => {
    it('rejects invalid device query parameters and immutable deviceId updates with 400', async () => {
      const badQueryRes = await client('/api/devices?status=invalid_state');
      const badQueryBody = await badQueryRes.json();

      assert.equal(badQueryRes.status, 400);
      assert.equal(badQueryBody.success, false);
      assert.equal(badQueryBody.status, 'fail');
      assert.equal(badQueryBody.path, '/api/devices?status=invalid_state');
      assert.ok(badQueryBody.timestamp);
      assert.ok(badQueryBody.details.some((d) => d.field === 'status'));

      const renameRes = await client('/api/devices/TURBINE_001', {
        method: 'PATCH',
        body: { deviceId: 'RENAMED_001', name: 'Updated Turbine' },
      });
      const renameBody = await renameRes.json();

      assert.equal(renameRes.status, 400);
      assert.equal(renameBody.success, false);
      assert.equal(renameBody.status, 'fail');
      assert.ok(renameBody.details.some((d) => d.field === 'deviceId'));
    });

    it('validates rule query filters and rule :id path parameters consistently', async () => {
      const badRuleQuery = await client('/api/rules?severity=unknown&enabled=maybe');
      const badRuleQueryBody = await badRuleQuery.json();

      assert.equal(badRuleQuery.status, 400);
      assert.equal(badRuleQueryBody.success, false);
      assert.equal(badRuleQueryBody.status, 'fail');
      assert.ok(badRuleQueryBody.details.some((d) => d.field === 'severity'));
      assert.ok(badRuleQueryBody.details.some((d) => d.field === 'enabled'));

      const badRuleIdRes = await client('/api/rules/invalid!rule@id');
      const badRuleIdBody = await badRuleIdRes.json();

      assert.equal(badRuleIdRes.status, 400);
      assert.equal(badRuleIdBody.success, false);
      assert.equal(badRuleIdBody.status, 'fail');
      assert.ok(badRuleIdBody.details.some((d) => d.field === 'id'));
    });

    it('validates alert acknowledged filter and :alertId path parameters', async () => {
      const badAckQuery = await client('/api/alerts?acknowledged=invalid');
      const badAckBody = await badAckQuery.json();

      assert.equal(badAckQuery.status, 400);
      assert.equal(badAckBody.success, false);
      assert.equal(badAckBody.status, 'fail');
      assert.ok(badAckBody.details.some((d) => d.field === 'acknowledged'));

      const badAlertId = await client('/api/alerts/bad!alert');
      const badAlertBody = await badAlertId.json();

      assert.equal(badAlertId.status, 400);
      assert.equal(badAlertBody.success, false);
      assert.ok(badAlertBody.details.some((d) => d.field === 'alertId'));

      const badAckParam = await client('/api/alerts/bad!alert/acknowledge', {
        method: 'PATCH',
      });
      assert.equal(badAckParam.status, 400);
    });
  });

  // =========================================================================
  // 2. Duplicate Device Requests & Consistent 409 Error Envelopes
  // =========================================================================
  describe('2. Duplicate Device Requests & Consistent 409 Responses', () => {
    it('rejects duplicate in-memory device registration (case-insensitive & padded) with structured 409', async () => {
      const dupRes = await client('/api/devices', {
        method: 'POST',
        body: { id: '  turbine_001  ', name: 'Duplicate Turbine', type: 'Temperature' },
      });
      const dupBody = await dupRes.json();

      assert.equal(dupRes.status, 409);
      assert.equal(dupBody.success, false);
      assert.equal(dupBody.status, 'fail');
      assert.match(dupBody.message, /already exists/i);
      assert.equal(dupBody.path, '/api/devices');
      assert.ok(dupBody.timestamp);
      assert.ok(Array.isArray(dupBody.details));
      assert.equal(dupBody.details[0].field, 'deviceId');
    });

    it('returns identical 409 structure when MongoDB pre-check or E11000 unique index rejects a duplicate', async (t) => {
      simulateConnectedDB(t, readyStateDescriptor);

      const originalFindOne = Device.findOne;
      const originalCreate = Device.create;
      t.after(() => {
        Device.findOne = originalFindOne;
        Device.create = originalCreate;
      });

      // Case A: MongoDB findOne detects existing device before insert
      Device.findOne = () => ({
        lean: async () => ({ deviceId: 'DUP_DB_01', name: 'Existing DB Device' }),
      });

      const precheckRes = await client('/api/devices', {
        method: 'POST',
        body: { deviceId: 'dup_db_01', name: 'Duplicate Precheck' },
      });
      const precheckBody = await precheckRes.json();

      assert.equal(precheckRes.status, 409);
      assert.equal(precheckBody.success, false);
      assert.equal(precheckBody.status, 'fail');
      assert.equal(precheckBody.details[0].field, 'deviceId');
      assert.ok(precheckBody.timestamp);

      // Case B: Concurrent race triggers MongoDB duplicate key code 11000
      Device.findOne = () => ({ lean: async () => null });
      Device.create = async () => {
        const err = new Error('E11000 duplicate key error collection');
        err.code = 11000;
        err.keyValue = { deviceId: 'DUP_RACE_02' };
        throw err;
      };

      const raceRes = await client('/api/devices', {
        method: 'POST',
        body: { deviceId: 'DUP_RACE_02', name: 'Race Duplicate' },
      });
      const raceBody = await raceRes.json();

      assert.equal(raceRes.status, 409);
      assert.equal(raceBody.success, false);
      assert.equal(raceBody.status, 'fail');
      assert.equal(raceBody.details[0].field, 'deviceId');
      assert.match(raceBody.message, /DUP_RACE_02/);
      assert.ok(raceBody.timestamp);
    });
  });

  // =========================================================================
  // 3. MongoDB Connection Failure Scenarios & Consistent 503 Responses
  // =========================================================================
  describe('3. MongoDB Connection Failure Scenarios', () => {
    it('throws clear errors in connectDB when URI is missing or MongoServerSelectionError occurs', async (t) => {
      await assert.rejects(
        () => connectDB(''),
        /MONGODB_URI is missing/i
      );

      const originalConnect = mongoose.connect;
      t.after(() => {
        mongoose.connect = originalConnect;
      });

      mongoose.connect = async () => {
        const err = new Error('Server selection timed out after 5000 ms');
        err.name = 'MongoServerSelectionError';
        throw err;
      };

      await assert.rejects(
        () => connectDB('mongodb://unreachable-host:27017/nexusflow'),
        (err) => err.name === 'MongoServerSelectionError'
      );
    });

    it('returns uniform 503 error envelopes on DB selection/network/timeout failures across APIs', async (t) => {
      simulateConnectedDB(t, readyStateDescriptor);

      const originalDeviceFind = Device.find;
      const originalTelemetryFind = Telemetry.find;
      const originalTelemetryCount = Telemetry.countDocuments;
      const originalRuleFind = Rule.find;

      t.after(() => {
        Device.find = originalDeviceFind;
        Telemetry.find = originalTelemetryFind;
        Telemetry.countDocuments = originalTelemetryCount;
        Rule.find = originalRuleFind;
      });

      Device.find = () => {
        const err = new Error('Could not connect to any servers in your MongoDB Atlas cluster');
        err.name = 'MongoServerSelectionError';
        throw err;
      };

      const devRes = await client('/api/devices');
      const devBody = await devRes.json();
      assert.equal(devRes.status, 503);
      assert.equal(devBody.success, false);
      assert.equal(devBody.status, 'error');
      assert.equal(devBody.message, 'Database service temporarily unavailable');
      assert.equal(devBody.path, '/api/devices');
      assert.ok(devBody.timestamp);

      Telemetry.find = () => ({
        sort: () => ({
          skip: () => ({
            limit: () => ({
              lean: async () => {
                const err = new Error('Socket timeout');
                err.name = 'MongoNetworkTimeoutError';
                throw err;
              },
            }),
          }),
        }),
      });
      Telemetry.countDocuments = async () => 0;

      const telRes = await client('/api/telemetry/history?deviceId=TURBINE_001');
      const telBody = await telRes.json();
      assert.equal(telRes.status, 503);
      assert.equal(telBody.success, false);
      assert.equal(telBody.status, 'error');
      assert.equal(telBody.message, 'Database service temporarily unavailable');

      Rule.find = () => ({
        sort: () => ({
          lean: async () => {
            const err = new Error('Operation timed out');
            err.name = 'MongoTimeoutError';
            throw err;
          },
        }),
      });

      const ruleRes = await client('/api/rules');
      const ruleBody = await ruleRes.json();
      assert.equal(ruleRes.status, 503);
      assert.equal(ruleBody.success, false);
      assert.equal(ruleBody.status, 'error');
      assert.equal(ruleBody.message, 'Database service temporarily unavailable');
    });

    it('reports database disconnected state gracefully on GET /api/health', async () => {
      const healthRes = await client('/api/health');
      const healthBody = await healthRes.json();

      assert.equal(healthRes.status, 200);
      assert.equal(healthBody.success, true);
      assert.equal(healthBody.database, 'disconnected');
    });
  });

  // =========================================================================
  // 4. WebSocket Disconnection & Reconnection Scenarios
  // =========================================================================
  describe('4. WebSocket Disconnection & Reconnection', () => {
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

    it('cleans up disconnected clients and resumes streaming on client reconnection & resubscription', async (t) => {
      // 1) Initial client connection & handshake
      const ws1 = new WebSocket(wsUrl);
      t.after(() => {
        if (ws1.readyState !== WebSocket.CLOSED) ws1.terminate();
      });
      const handshake1 = await waitForWsEvent(ws1, 'connected');
      assert.equal(handshake1.event, 'connected');
      assert.equal(websocketService.clients.size, 1);

      // 2) Graceful client disconnection cleans up server client registry
      const disconnectEventPromise = new Promise((resolve) => {
        websocketService.once('clientDisconnected', resolve);
      });
      const closePromise = new Promise((resolve) => ws1.once('close', resolve));
      ws1.close();
      await Promise.all([disconnectEventPromise, closePromise]);
      assert.equal(websocketService.clients.size, 0);

      // 3) Reconnect with a fresh WebSocket client and resubscribe to TURBINE_001
      const ws2 = new WebSocket(wsUrl);
      t.after(() => {
        if (ws2.readyState !== WebSocket.CLOSED) ws2.terminate();
      });
      const handshake2 = await waitForWsEvent(ws2, 'connected');
      assert.equal(handshake2.event, 'connected');
      assert.equal(websocketService.clients.size, 1);

      const subscribedPromise = waitForWsEvent(ws2, 'subscribed');
      ws2.send(
        JSON.stringify({
          action: 'subscribe',
          deviceIds: ['TURBINE_001'],
        })
      );
      const subAck = await subscribedPromise;
      assert.deepEqual(subAck.deviceIds, ['TURBINE_001']);

      // 4) Ingest telemetry via REST and verify reconnected client receives live stream
      const telemetryPromise = waitForWsEvent(
        ws2,
        'telemetry',
        (msg) => msg.deviceId === 'TURBINE_001'
      );
      const telRes = await client('/api/telemetry', {
        method: 'POST',
        body: { deviceId: 'TURBINE_001', temperature: 76.4 },
      });
      assert.equal(telRes.status, 201);

      const liveMsg = await telemetryPromise;
      assert.equal(liveMsg.data.temperature, 76.4);

      const close2Promise = new Promise((resolve) => ws2.once('close', resolve));
      ws2.close();
      await close2Promise;
    });

    it('terminates unresponsive stale sockets during heartbeat check while preserving healthy sockets', async () => {
      const wsHealthy = new WebSocket(wsUrl);
      const wsStale = new WebSocket(wsUrl);
      await Promise.all([
        waitForWsEvent(wsHealthy, 'connected'),
        waitForWsEvent(wsStale, 'connected'),
      ]);
      assert.equal(websocketService.clients.size, 2);

      // Mark one server-side client socket stale (missed previous ping/pong)
      const serverSockets = Array.from(websocketService.clients);
      const staleSocket = serverSockets[0];
      const healthySocket = serverSockets[1];
      staleSocket.isAlive = false;
      healthySocket.isAlive = true;

      websocketService._checkHeartbeats();

      // Wait briefly for TCP socket termination propagation
      await new Promise((resolve) => setTimeout(resolve, 50));
      assert.equal(websocketService.clients.size, 1);

      await Promise.all([
        new Promise((resolve) => {
          if (wsHealthy.readyState === WebSocket.CLOSED) return resolve();
          wsHealthy.once('close', resolve);
          wsHealthy.close();
        }),
        new Promise((resolve) => {
          if (wsStale.readyState === WebSocket.CLOSED) return resolve();
          wsStale.once('close', resolve);
          wsStale.terminate();
        }),
      ]);
    });
  });
});
