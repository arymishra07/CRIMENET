import { Router } from 'express';
import { checkReadiness } from '../health/readiness.js';
import { readinessInput } from '../health/probes.js';
import { logger } from '../utils/logger.js';

/**
 * GET /healthz           the process is up (container health check).
 * GET /api/health/ready  every dependency answers; 503 otherwise. /readyz is the same.
 */
const healthRouter = Router();
const readyRouter = Router();

healthRouter.get('/', (_req, res) => {
  res.status(200).json({ status: 'ok' });
});

readyRouter.get('/', async (_req, res) => {
  const report = await checkReadiness(readinessInput(), (service, err) =>
    logger.warn({ service, err }, 'readiness probe failed'),
  );
  res.status(report.status === 'ok' ? 200 : 503).json(report);
});

export { healthRouter, readyRouter };
