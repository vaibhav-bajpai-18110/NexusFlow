import { Router } from 'express';
import {
  acknowledgeAlert,
  generateAlert,
} from '../controllers/alert.controller.js';
import {
  createRule,
  deleteRule,
  evaluateTelemetryRules,
  getRule,
  getRuleAlerts,
  getRules,
  testRule,
  updateRule,
} from '../controllers/rule.controller.js';
import {
  validateCreateRule,
  validateRuleIdParam,
  validateRuleQuery,
  validateUpdateRule,
} from '../middleware/validateRule.js';

const router = Router();

// Test dry-run endpoint (placed before :id route)
router.post('/test', testRule);

// RxJS Evaluation & Alerts endpoints (placed before :id route)
router.get('/alerts', getRuleAlerts);
router.post('/alerts/generate', generateAlert);
router.patch('/alerts/:alertId/acknowledge', acknowledgeAlert);
router.post('/evaluate', evaluateTelemetryRules);

// Rules CRUD routes
router.get('/', validateRuleQuery, getRules);
router.get('/:id', validateRuleIdParam, getRule);
router.post('/', validateCreateRule, createRule);
router.put('/:id', validateRuleIdParam, validateUpdateRule, updateRule);
router.patch('/:id', validateRuleIdParam, validateUpdateRule, updateRule);
router.delete('/:id', validateRuleIdParam, deleteRule);

// Test specific rule by ID
router.post('/:id/test', validateRuleIdParam, testRule);

export default router;
