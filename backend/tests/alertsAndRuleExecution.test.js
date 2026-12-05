import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, beforeEach, describe, it } from 'node:test';
import { WebSocket } from 'ws';
import app from '../src/app.js';
import { deviceService } from '../src/services/device.service.js';
import { ruleService } from '../src/services/rule.service.js';
import {
  ruleEvaluationService,
  RuleEvaluationService,
} from '../src/services/ruleEvaluation.service.js';
import { telemetryService } from '../src/services/telemetry.service.js';
import { websocketService } from '../src/services/websocket.service.js';
import { createTestClient } from './helpers/testClient.js';

process.env.NODE_ENV = 'test';

const client = createTestClient(app);

describe('Alert Generation APIs, Rule Validation & Error Isolation (Task 17)', () => {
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
  // 1. Alert Generation & Management APIs (/api/alerts)
  // =========================================================================
  describe('1. Alert Generation & Management APIs', () => {
    it('generates explicit alert via POST /api/alerts, broadcasts over WS with alertId, and supports acknowledgment', async () => {
      const ws = new WebSocket(wsUrl);
      await new Promise((resolve) => ws.on('open', resolve));

      const wsAlertPromise = new Promise((resolve) => {
        ws.on('message', (raw) => {
          const parsed = JSON.parse(raw.toString());
          if (parsed.event === 'alert') resolve(parsed);
        });
      });

      const createRes = await client('/api/alerts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          deviceId: 'TURBINE_001',
          metric: 'temperature',
          value: 97.4,
          severity: 'critical',
          message: 'Manual overheating emergency triggered',
        }),
      });
      const createBody = await createRes.json();

      assert.equal(createRes.status, 201);
      assert.equal(createBody.success, true);
      assert.equal(createBody.data.deviceId, 'TURBINE_001');
      assert.equal(createBody.data.severity, 'critical');
      assert.equal(createBody.data.acknowledged, false);
      assert.ok(createBody.data.alertId);

      const wsAlert = await wsAlertPromise;
      assert.equal(wsAlert.data.alertId, createBody.data.alertId);
      assert.equal(wsAlert.data.acknowledged, false);

      // Lookup single alert by alertId
      const getRes = await client(`/api/alerts/${createBody.data.alertId}`);
      const getBody = await getRes.json();
      assert.equal(getRes.status, 200);
      assert.equal(getBody.data.alertId, createBody.data.alertId);

      // Acknowledge alert
      const ackRes = await client(`/api/alerts/${createBody.data.alertId}/acknowledge`, {
        method: 'PATCH',
      });
      const ackBody = await ackRes.json();
      assert.equal(ackRes.status, 200);
      assert.equal(ackBody.data.acknowledged, true);
      assert.ok(ackBody.data.acknowledgedAt);

      // Filter unacknowledged vs acknowledged
      const ackedListRes = await client('/api/alerts?acknowledged=true');
      const ackedList = await ackedListRes.json();
      assert.equal(ackedList.count, 1);

      const unackedListRes = await client('/api/alerts?acknowledged=false');
      const unackedList = await unackedListRes.json();
      assert.equal(unackedList.count, 0);

      ws.close();
    });

    it('generates alerts from rule evaluation via POST /api/alerts/generate', async () => {
      // Threshold breach -> 201 Created with generated alerts
      const breachRes = await client('/api/alerts/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          telemetry: {
            deviceId: 'TURBINE_001',
            temperature: 91.2,
          },
        }),
      });
      const breachBody = await breachRes.json();
      assert.equal(breachRes.status, 201);
      assert.equal(breachBody.alertsGenerated, 1);
      assert.equal(breachBody.data[0].deviceId, 'TURBINE_001');
      assert.equal(breachBody.data[0].value, 91.2);

      // Normal telemetry -> 200 OK with 0 alerts generated
      const normalRes = await client('/api/alerts/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          telemetry: {
            deviceId: 'TURBINE_001',
            temperature: 68.5,
          },
        }),
      });
      const normalBody = await normalRes.json();
      assert.equal(normalRes.status, 200);
      assert.equal(normalBody.alertsGenerated, 0);
    });

    it('returns alert statistics and handles clear/not-found/validation errors cleanly', async () => {
      await client('/api/alerts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          deviceId: 'MOTOR_002',
          severity: 'warning',
          message: 'High vibration',
        }),
      });

      const statsRes = await client('/api/alerts/stats');
      const statsBody = await statsRes.json();
      assert.equal(statsRes.status, 200);
      assert.equal(statsBody.data.totalAlerts, 1);
      assert.equal(statsBody.data.unacknowledgedCount, 1);
      assert.equal(statsBody.data.bySeverity.warning, 1);

      // 400 on invalid manual alert fields
      const badGenRes = await client('/api/alerts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deviceId: 'A', severity: 'catastrophic', value: 'bad' }),
      });
      const badGenBody = await badGenRes.json();
      assert.equal(badGenRes.status, 400);
      assert.ok(badGenBody.details.some((d) => d.field === 'deviceId'));
      assert.ok(badGenBody.details.some((d) => d.field === 'severity'));
      assert.ok(badGenBody.details.some((d) => d.field === 'value'));

      // 400 on invalid query filter
      const badQueryRes = await client('/api/alerts?severity=invalid');
      assert.equal(badQueryRes.status, 400);

      // 404 on unknown alertId
      const notFoundRes = await client('/api/alerts/ALERT_NON_EXISTENT');
      assert.equal(notFoundRes.status, 404);

      const ackNotFoundRes = await client('/api/alerts/ALERT_NON_EXISTENT/acknowledge', {
        method: 'PATCH',
      });
      assert.equal(ackNotFoundRes.status, 404);

      // Clear alerts
      const clearRes = await client('/api/alerts', { method: 'DELETE' });
      assert.equal(clearRes.status, 200);
      const afterClearRes = await client('/api/alerts');
      const afterClearBody = await afterClearRes.json();
      assert.equal(afterClearBody.count, 0);
    });
  });

  // =========================================================================
  // 2. Telemetry-to-Rule-to-Alert Integration Flow
  // =========================================================================
  describe('2. Live Telemetry Events Integrated with Rule Conditions & Alerts', () => {
    it('evaluates live telemetry ingestion against saved rules and exposes alert via /api/alerts', async () => {
      const ingestRes = await client('/api/telemetry', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          deviceId: 'MOTOR_002',
          vibration: 3.7,
        }),
      });
      assert.equal(ingestRes.status, 201);

      const alertsRes = await client('/api/alerts?deviceId=MOTOR_002');
      const alertsBody = await alertsRes.json();

      assert.equal(alertsRes.status, 200);
      assert.equal(alertsBody.count, 1);
      assert.equal(alertsBody.data[0].ruleId, 'RULE_002');
      assert.equal(alertsBody.data[0].value, 3.7);
      assert.ok(alertsBody.data[0].alertId);

      // Verify rule lastTriggeredAt updated
      const ruleRes = await client('/api/rules/RULE_002');
      const ruleBody = await ruleRes.json();
      assert.ok(ruleBody.data.lastTriggeredAt);
    });
  });

  // =========================================================================
  // 3. Rule Condition & Window Validation
  // =========================================================================
  describe('3. Strict Rule Condition & Window Validation', () => {
    it('accepts valid sliding window rule configuration and rejects invalid window parameters', async () => {
      const validRes = await client('/api/rules', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Rolling Temp Window Rule',
          deviceId: 'BOILER_004',
          metric: 'temperature',
          condition: {
            operator: '>',
            threshold: 85,
            window: { type: 'avg', size: 5 },
          },
        }),
      });
      assert.equal(validRes.status, 201);

      const invalidWindowRes = await client('/api/rules', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Bad Window Rule',
          deviceId: 'BOILER_004',
          metric: 'temperature',
          condition: {
            operator: '>',
            threshold: 85,
            window: { type: 'median', size: 200 },
          },
        }),
      });
      const invalidWindowBody = await invalidWindowRes.json();
      assert.equal(invalidWindowRes.status, 400);
      assert.ok(invalidWindowBody.details.some((d) => d.field === 'condition.window.type'));
      assert.ok(invalidWindowBody.details.some((d) => d.field === 'condition.window.size'));
    });

    it('validates inline rule conditions on POST /api/rules/test and custom rules on POST /api/rules/evaluate', async () => {
      const badTestRes = await client('/api/rules/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          rule: {
            deviceId: 'TURBINE_001',
            metric: 'temperature',
            condition: { operator: 'bad_op', threshold: 80 },
          },
          telemetry: { deviceId: 'TURBINE_001', temperature: 90 },
        }),
      });
      const badTestBody = await badTestRes.json();
      assert.equal(badTestRes.status, 400);
      assert.ok(badTestBody.details.some((d) => d.field === 'condition.operator'));

      const badEvalRes = await client('/api/rules/evaluate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          telemetry: { deviceId: 'TURBINE_001', temperature: 90 },
          rules: [
            {
              ruleId: 'BAD_CUSTOM',
              deviceId: 'TURBINE_001',
              metric: 'temperature',
              condition: { operator: '>', threshold: 'NaN' },
            },
          ],
        }),
      });
      const badEvalBody = await badEvalRes.json();
      assert.equal(badEvalRes.status, 400);
      assert.ok(badEvalBody.details.some((d) => d.field === 'rules[0].condition.threshold'));
    });
  });

  // =========================================================================
  // 4. Rule Execution Error Isolation
  // =========================================================================
  describe('4. Rule Execution Error Isolation', () => {
    it('isolates exceptions during individual rule evaluation without aborting remaining rules', () => {
      const engine = new RuleEvaluationService();
      const emittedErrors = [];
      engine.on('evaluationError', (err) => emittedErrors.push(err));

      const faultyRule = {
        ruleId: 'RULE_BROKEN',
        name: 'Broken Getter Rule',
        deviceId: 'TURBINE_001',
        metric: 'temperature',
        get condition() {
          throw new Error('Corrupted rule condition state');
        },
        enabled: true,
        status: 'active',
      };

      const healthyRule = {
        ruleId: 'RULE_HEALTHY',
        name: 'Healthy Temp Rule',
        deviceId: 'TURBINE_001',
        metric: 'temperature',
        condition: { operator: '>', threshold: 80 },
        action: { type: 'alert', severity: 'critical' },
        enabled: true,
        status: 'active',
      };

      const results = engine.evaluateTelemetry(
        { deviceId: 'TURBINE_001', temperature: 95 },
        [faultyRule, healthyRule]
      );

      assert.equal(results.length, 2);
      assert.equal(results[0].matched, false);
      assert.match(results[0].error, /Corrupted rule condition state/);
      assert.equal(results[1].matched, true);
      assert.equal(results[1].ruleId, 'RULE_HEALTHY');

      assert.equal(emittedErrors.length, 1);
      assert.equal(engine.getExecutionErrors().length, 1);
      assert.equal(engine.getStats().totalExecutionErrors, 1);
    });
  });
});
