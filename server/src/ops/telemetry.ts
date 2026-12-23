import { NodeSDK } from '@opentelemetry/sdk-node';
import { HttpInstrumentation } from '@opentelemetry/instrumentation-http';
import { ExpressInstrumentation } from '@opentelemetry/instrumentation-express';
import { trace, context, propagation } from '@opentelemetry/api';
import promClient from 'prom-client';
import type { Request, Response, NextFunction } from 'express';
import { env } from '../env.js';
import { hostOf, isInBoundary } from '../config/boundary.js';
import { readRawEnv, type RawEnv } from '../config/raw-env.js';
import { logger } from '../utils/logger.js';

// Setup Prometheus metrics
const register = new promClient.Registry();

// Default Node.js metrics
promClient.collectDefaultMetrics({ register });

// Only what something records: a metric that stays 0 for ever reads as "all is well".
export const metrics = {
  requestLatency: new promClient.Histogram({
    name: 'http_request_duration_seconds',
    help: 'Duration of HTTP requests in seconds',
    labelNames: ['method', 'route', 'status_code'],
    buckets: [0.1, 0.5, 1, 2, 5]
  }),
  auditChainVerificationStatus: new promClient.Gauge({
    name: 'audit_chain_verification_status',
    help: '1 if the last check found the audit log sound, 0 if it did not, -1 if it has not been checked'
  }),
  work: new promClient.Gauge({
    name: 'crimenet_work',
    help: 'Jobs, files and alerts that wait or are stuck, see ops/work-counts.ts',
    labelNames: ['what', 'state']
  }),
  workKnown: new promClient.Gauge({
    name: 'crimenet_work_known',
    help: '1 if crimenet_work could be counted just now, 0 if the database did not answer'
  })
};

// A gauge starts at 0, which would read as a failed check.
metrics.auditChainVerificationStatus.set(-1);

Object.values(metrics).forEach(metric => register.registerMetric(metric));

export const telemetrySdk = new NodeSDK({
  instrumentations: [
    new HttpInstrumentation(),
    new ExpressInstrumentation(),
  ],
});

/**
 * The settings, read by the library itself, that would send traces to a host outside the network. A trace
 * holds the addresses that were called, with case ids and search words in them. A settings file could name any host.
 */
export function outsideTraceSettings(raw: RawEnv): string[] {
  if (env.EXTERNAL_PROVIDER_ALLOWED_CLASSIFICATIONS === 'RESTRICTED') return [];
  return Object.keys(raw).filter((key) => {
    if (!raw[key]?.trim()) return false;
    if (key === 'OTEL_CONFIG_FILE') return true;
    return /^OTEL_EXPORTER_.*ENDPOINT$/.test(key) && !isInBoundary(hostOf(raw[key]), env.IN_BOUNDARY_HOSTS);
  });
}

export function startTelemetry(): void {
  const outside = outsideTraceSettings(readRawEnv());
  if (outside.length === 0) return telemetrySdk.start();
  logger.error(`[Egress] traces are off: ${outside.join(', ')} may lead outside the network`);
}

/** The pattern of the route. An address nobody answered to can hold a case id or a file name. */
const routeOf = (req: Request): string => (req.route?.path ? String(req.route.path) : 'none');

// Middleware to track HTTP request metrics and propagate traceparent
export function telemetryMiddleware(req: Request, res: Response, next: NextFunction) {
  const start = process.hrtime();
  
  // Propagate trace context if provided
  const traceparent = req.headers['traceparent'] as string;
  if (traceparent) {
    const extractedCtx = propagation.extract(context.active(), req.headers);
    context.with(extractedCtx, () => {
      res.on('finish', () => {
        const diff = process.hrtime(start);
        const duration = diff[0] + diff[1] / 1e9;
        metrics.requestLatency.observe(
          { method: req.method, route: routeOf(req), status_code: res.statusCode },
          duration
        );
      });
      next();
    });
  } else {
    res.on('finish', () => {
      const diff = process.hrtime(start);
      const duration = diff[0] + diff[1] / 1e9;
      metrics.requestLatency.observe(
        { method: req.method, route: routeOf(req), status_code: res.statusCode },
        duration
      );
    });
    next();
  }
}

// Protected /metrics endpoint handler
export async function metricsHandler(req: Request, res: Response) {
  metrics.work.reset();
  try {
    // Loaded here: this file has to be read before anything that opens a connection.
    const { workCounts } = await import('./work-counts.js');
    for (const { what, state, count } of await workCounts()) metrics.work.set({ what, state }, count);
    metrics.workKnown.set(1);
  } catch (err) {
    logger.warn({ err }, 'work could not be counted');
    metrics.workKnown.set(0);
  }
  res.set('Content-Type', register.contentType);
  res.end(await register.metrics());
}
