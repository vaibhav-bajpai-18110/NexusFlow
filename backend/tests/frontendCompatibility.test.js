import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import app from '../src/app.js';
import { deviceService } from '../src/services/device.service.js';
import { ruleService } from '../src/services/rule.service.js';
import { ruleEvaluationService } from '../src/services/ruleEvaluation.service.js';
import { telemetryService } from '../src/services/telemetry.service.js';
import { createTestClient } from './helpers/testClient.js';

process.env.NODE_ENV = 'test';

const client = createTestClient(app);

/**
 * Mirrors frontend/src/services/apiClient.js formatApiError() behavior
 * to confirm backend errors render cleanly in the React UI.
 */
function simulateFrontendFormatApiError(payload, fallback) {
  const message = payload?.message || fallback;
  const details = Array.isArray(payload?.details)
    ? payload.details.map((detail) => detail?.message).filter(Boolean).join(' ')
    : '';
  return details ? `${message} ${details}` : message;
}

describe('Frontend Compatibility, Device, Telemetry & Validation Suite (Task 15)', () => {
  beforeEach(() => {
    deviceService.resetToDefaults();
    telemetryService.clear();
    ruleService.resetToDefaults();
    ruleEvaluationService.reset();
  });

  // =========================================================================
  // 1. Frontend deviceApi.js & DeviceRegistrationForm / DeviceList Contract
  // =========================================================================
  describe('1. Frontend Device API Compatibility', () => {
    it('GET /api/devices returns array with fields required by DeviceList & TelemetryPanel', async () => {
      const res = await client('/api/devices');
      const body = await res.json();

      assert.equal(res.status, 200);
      assert.equal(body.success, true);
      assert.ok(Array.isArray(body.data));
      assert.ok(body.data.length >= 4);

      for (const dev of body.data) {
        assert.ok(dev.deviceId || dev.id, 'Device must include deviceId or id');
        assert.ok(dev.name, 'Device must include name');
        assert.ok(dev.type || dev.deviceType, 'Device must include type');
        assert.ok(dev.status, 'Device must include status');
        assert.ok('lastValue' in dev);
        assert.ok('unit' in dev);
        assert.ok('lastSeen' in dev);
      }
    });

    it('POST /api/devices handles all DeviceRegistrationForm types including Other and whitespace fallback', async () => {
      const otherRes = await client('/api/devices', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Auxiliary Flow Meter',
          deviceId: 'flow_meter_01',
          type: 'Other',
        }),
      });
      const otherBody = await otherRes.json();

      assert.equal(otherRes.status, 201);
      assert.equal(otherBody.success, true);
      assert.equal(otherBody.data.deviceId, 'FLOW_METER_01');
      assert.equal(otherBody.data.id, 'FLOW_METER_01');
      assert.equal(otherBody.data.type, 'Other');
      assert.equal(otherBody.data.status, 'offline');

      const blankTypeRes = await client('/api/devices', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Generic Sensor',
          deviceId: 'GEN_SENSOR_02',
          type: '   ',
        }),
      });
      const blankTypeBody = await blankTypeRes.json();
      assert.equal(blankTypeRes.status, 201);
      assert.equal(blankTypeBody.data.type, 'General');
    });

    it('GET /api/devices/:id supports encodeURIComponent IDs from fetchDevice()', async () => {
      const res = await client(`/api/devices/${encodeURIComponent('TURBINE_001')}`);
      const body = await res.json();

      assert.equal(res.status, 200);
      assert.equal(body.success, true);
      assert.equal(body.data.deviceId, 'TURBINE_001');
      assert.equal(body.data.id, 'TURBINE_001');
    });

    it('PUT /api/devices/:id updates device and preserves non-empty type', async () => {
      const res = await client('/api/devices/PUMP_003', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Cooling Pump 03',
          status: 'online',
          type: '   ',
        }),
      });
      const body = await res.json();

      assert.equal(res.status, 200);
      assert.equal(body.success, true);
      assert.equal(body.data.name, 'Cooling Pump 03');
      assert.equal(body.data.status, 'online');
      assert.equal(body.data.type, 'Pressure');
    });
  });

  // =========================================================================
  // 2. Frontend telemetryApi.js & TelemetryPanel / TelemetryHistory Contract
  // =========================================================================
  describe('2. Frontend Telemetry API Compatibility', () => {
    it('GET /api/telemetry/latest matches fetchLatestTelemetry() with and without deviceId query param', async () => {
      await client('/api/telemetry', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          deviceId: 'TURBINE_001',
          temperature: 81.4,
          pressure: 43.2,
          timestamp: '2026-12-04T10:00:00.000Z',
        }),
      });

      // Without deviceId -> array
      const allRes = await client('/api/telemetry/latest');
      const allBody = await allRes.json();
      assert.equal(allRes.status, 200);
      assert.equal(allBody.success, true);
      assert.ok(Array.isArray(allBody.data));
      assert.equal(allBody.data[0].deviceId, 'TURBINE_001');
      assert.equal(allBody.data[0].metrics.temperature, 81.4);

      // With ?deviceId=TURBINE_001 -> single object (handled by fetchLatestTelemetry)
      const singleRes = await client('/api/telemetry/latest?deviceId=TURBINE_001');
      const singleBody = await singleRes.json();
      assert.equal(singleRes.status, 200);
      assert.equal(singleBody.success, true);
      assert.equal(singleBody.data.deviceId, 'TURBINE_001');
      assert.equal(singleBody.data.metrics.pressure, 43.2);
    });

    it('GET /api/telemetry/history returns descending sorted data array for TelemetryHistory chart', async () => {
      await client('/api/telemetry/batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify([
          { deviceId: 'BOILER_004', temperature: 70.1, timestamp: '2026-12-04T09:00:00.000Z' },
          { deviceId: 'BOILER_004', temperature: 75.6, timestamp: '2026-12-04T09:05:00.000Z' },
          { deviceId: 'BOILER_004', temperature: 79.2, timestamp: '2026-12-04T09:10:00.000Z' },
        ]),
      });

      const res = await client('/api/telemetry/history?limit=40&deviceId=BOILER_004');
      const body = await res.json();

      assert.equal(res.status, 200);
      assert.equal(body.success, true);
      assert.ok(Array.isArray(body.data));
      assert.equal(body.data.length, 3);
      // Newest first so TelemetryHistory slice().reverse() plots chronologically
      assert.equal(body.data[0].metrics.temperature, 79.2);
      assert.equal(body.data[2].metrics.temperature, 70.1);
    });
  });

  // =========================================================================
  // 3. Frontend RuleManagement.jsx Compatibility
  // =========================================================================
  describe('3. Frontend RuleManagement.jsx Compatibility', () => {
    it('POST /api/rules accepts flat frontend RuleManagement payload { name, deviceId, metric, condition: "greater_than", threshold }', async () => {
      const frontendRulePayload = {
        name: 'Frontend Temp Alert',
        deviceId: 'TURBINE_001',
        metric: 'temperature',
        condition: 'greater_than',
        threshold: 88,
      };

      const res = await client('/api/rules', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(frontendRulePayload),
      });
      const body = await res.json();

      assert.equal(res.status, 201);
      assert.equal(body.success, true);
      assert.equal(body.data.name, 'Frontend Temp Alert');
      assert.equal(body.data.condition.operator, '>');
      assert.equal(body.data.condition.threshold, 88);
    });

    it('POST /api/rules normalizes all frontend condition names cleanly', async () => {
      const mapping = [
        ['greater_than_or_equal', '>='],
        ['less_than', '<'],
        ['less_than_or_equal', '<='],
        ['equal_to', '=='],
        ['not_equal_to', '!='],
      ];

      for (const [frontendCond, expectedOp] of mapping) {
        const res = await client('/api/rules', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: `Rule ${frontendCond}`,
            deviceId: 'TURBINE_001',
            metric: 'temperature',
            condition: frontendCond,
            threshold: 50,
          }),
        });
        const body = await res.json();
        assert.equal(res.status, 201);
        assert.equal(body.data.condition.operator, expectedOp);
      }
    });

    it('POST /api/rules rejects unknown flat condition names with structured 400 error', async () => {
      const res = await client('/api/rules', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Bad Frontend Rule',
          deviceId: 'TURBINE_001',
          metric: 'temperature',
          condition: 'roughly_around',
          threshold: 50,
        }),
      });
      const body = await res.json();

      assert.equal(res.status, 400);
      assert.equal(body.success, false);
      assert.ok(body.details.some((d) => d.field === 'condition.operator'));
    });
  });

  // =========================================================================
  // 4. Error Response Format Compatibility with apiClient.js formatApiError
  // =========================================================================
  describe('4. Frontend formatApiError Compatibility', () => {
    it('formats validation and conflict error responses cleanly for UI display', async () => {
      const dupRes = await client('/api/devices', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Dup', deviceId: 'TURBINE_001', type: 'Temperature' }),
      });
      const dupBody = await dupRes.json();
      assert.equal(dupRes.status, 409);
      assert.equal(dupBody.success, false);
      assert.match(simulateFrontendFormatApiError(dupBody, 'Fallback'), /already exists/i);

      const invalidTelRes = await client('/api/telemetry', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deviceId: '', temperature: 'abc' }),
      });
      const invalidTelBody = await invalidTelRes.json();
      assert.equal(invalidTelRes.status, 400);
      assert.equal(invalidTelBody.success, false);
      const formattedMsg = simulateFrontendFormatApiError(invalidTelBody, 'Fallback');
      assert.match(formattedMsg, /deviceId cannot be empty/);
      assert.match(formattedMsg, /must be a valid number/);
    });
  });
});
