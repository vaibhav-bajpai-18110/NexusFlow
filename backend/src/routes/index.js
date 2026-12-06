import { Router } from 'express';
import alertRoutes from './alert.routes.js';
import deviceRoutes from './device.routes.js';
import healthRoutes from './health.routes.js';
import ruleRoutes from './rule.routes.js';
import telemetryRoutes from './telemetry.routes.js';

const router = Router();

router.get('/', (_req, res) => {
  res.status(200).json({
    success: true,
    status: 'ok',
    service: 'NexusFlow API',
    endpoints: {
      health: '/api/health',
      devices: '/api/devices',
      telemetry: '/api/telemetry',
      rules: '/api/rules',
      alerts: '/api/alerts',
      websocket: '/ws',
    },
    timestamp: new Date().toISOString(),
  });
});

router.use('/health', healthRoutes);
router.use('/devices', deviceRoutes);
router.use('/telemetry', telemetryRoutes);
router.use('/rules', ruleRoutes);
router.use('/alerts', alertRoutes);

export default router;
