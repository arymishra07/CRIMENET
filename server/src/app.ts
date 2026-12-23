import { startTelemetry, telemetryMiddleware, metricsHandler } from './ops/telemetry.js';
startTelemetry();

import { logger } from './utils/logger.js';
import express from 'express';
import cors from 'cors';
import { toNodeHandler } from 'better-auth/node';
import { auth } from './lib/auth.js';
import { env } from './env.js';
import { inngest } from './inngest/client.js';
import { functions } from './inngest/index.js';
import { serve } from 'inngest/express';
import { errorHandler } from './middleware/error-handler.middleware.js';
import { registerRoutes } from './routes/index.js';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import { validateOrigin, rateLimitGlobal, isSessionUpkeep } from './middleware/perimeter.middleware.js';
import { auditContextMiddleware } from './middleware/audit-context.middleware.js';
import { startOutboxRelay } from './outbox-relay.js';
import { setClientAddress } from './auth/client-address.js';

export const app = express();

app.use(telemetryMiddleware);

import { requireAuth } from './middleware/require-auth.middleware.js';
import { requirePermission } from './auth/rbac.middleware.js';

// Protected metrics endpoint
app.get('/metrics', requireAuth, requirePermission('system', 'config'), metricsHandler);

app.use(auditContextMiddleware);

if (env.TRUST_PROXY) {
  app.set('trust proxy', 1);
}

app.use(helmet({
  contentSecurityPolicy: env.NODE_ENV === 'production' ? undefined : false,
}));

app.use(
  cors({
    credentials: true,
    origin: env.CORS_ORIGINS.split(',').map((o) => o.trim()),
  }),
);

app.use(validateOrigin);
app.use(rateLimitGlobal);

// Only a ceiling against floods: a sign-in takes about ten requests, and a whole station can sit
// behind one address. The tries themselves are counted in auth/browser-check.plugin.ts.
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 3000,
  skip: isSessionUpkeep,
  message: { code: 'TOO_MANY_REQUESTS', message: 'Too many requests from this network. Wait a few minutes.' },
});
app.use('/api/auth', authLimiter, setClientAddress);

// Better Auth handles its own body-parsing internally
app.all('/api/auth/{*any}', toNodeHandler(auth));

app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true }));

// The library reads INNGEST_SIGNING_KEY and checks each request against it outside dev mode.
app.use('/api/inngest', serve({ client: inngest, functions }));

import { sensitiveMaskMiddleware } from './sensitive/mask.middleware.js';

// All feature routes + /healthz are registered here.
app.use(sensitiveMaskMiddleware);
registerRoutes(app);

app.use(errorHandler);

// Start the relay
startOutboxRelay();

import { runStartupSelfCheck } from './utils/startup-check.js';

const server = app.listen(env.PORT, () => {
  logger.info(`CrimeNet server listening on PORT ${env.PORT}`);
  runStartupSelfCheck();
});

async function shutdown(signal: string) {
  logger.info(`Received ${signal}, shutting down gracefully...`);
  server.close(async () => {
    logger.info('HTTP server closed.');
    const { default: prisma } = await import('./lib/db.js');
    await prisma.$disconnect();
    logger.info('Prisma disconnected.');
    
    const { default: neo4jDriver } = await import('./graph/neo4j.client.js');
    await neo4jDriver.close();
    logger.info('Neo4j disconnected.');
    
    process.exit(0);
  });
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
