/** Page speed measurements from the browser. Numbers and metric names only: nothing about the user. */
import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../utils/async-handler.js';
import { logger } from '../utils/logger.js';

export const telemetryRouter = Router();

const metricSchema = z.object({
  eventType: z.literal('performance_metric'),
  metric: z.object({
    name: z.enum(['CLS', 'FCP', 'FID', 'INP', 'LCP', 'TTFB', 'Next.js-hydration', 'Next.js-route-change-to-render', 'Next.js-render']),
    value: z.number().finite(),
    rating: z.enum(['good', 'needs-improvement', 'poor']).optional(),
  }),
});

telemetryRouter.post('/',
  asyncHandler(async (req, res) => {
    const { metric } = metricSchema.parse(req.body);
    logger.info({ metric: metric.name, value: metric.value, rating: metric.rating }, 'web vital');
    res.status(204).end();
  }),
);
