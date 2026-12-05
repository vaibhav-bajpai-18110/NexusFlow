import { Router } from 'express';
import {
  acknowledgeAlert,
  clearAlerts,
  generateAlert,
  getAlertById,
  getAlerts,
  getAlertStats,
} from '../controllers/alert.controller.js';

const router = Router();

// Named endpoints placed before :alertId
router.get('/stats', getAlertStats);
router.post('/generate', generateAlert);

// Collection routes
router.get('/', getAlerts);
router.post('/', generateAlert);
router.delete('/', clearAlerts);

// Item & acknowledgment routes
router.get('/:alertId', getAlertById);
router.patch('/:alertId/acknowledge', acknowledgeAlert);
router.post('/:alertId/acknowledge', acknowledgeAlert);

export default router;
