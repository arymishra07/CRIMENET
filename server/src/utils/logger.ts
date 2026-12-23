import pino from 'pino';
import { auditContextStorage } from '../middleware/audit-context.middleware.js';
import { readEnvVar } from '../config/raw-env.js';

// The logger must work before (and even if) settings validation runs, so it reads NODE_ENV
// through the raw settings layer (after the .env files are loaded) instead of `env.ts`.
const nodeEnv = readEnvVar('NODE_ENV') ?? 'development';
const isDev = nodeEnv !== 'production';

/**
 * What a log line keeps of an error. Libraries hang the request, the reply or the text a model wrote on
 * their errors, and logs are read and copied by people who may not open the case.
 */
export function plainError(error: unknown): unknown {
  if (!(error instanceof Error)) return error;
  const { code, status, statusCode } = error as Error & Record<string, unknown>;
  return { type: error.name, message: error.message, stack: error.stack, code, status: status ?? statusCode };
}

export const logger = pino({
  serializers: { err: plainError, error: plainError },
  level: isDev ? 'debug' : 'info',
  formatters: {
    bindings: (bindings) => {
      return { ...bindings, env: nodeEnv };
    },
    level: (label) => {
      return { level: label.toUpperCase() };
    },
  },
  timestamp: () => `,"time":"${new Date().toISOString()}","timeLocal":"${new Date().toLocaleString('en-US', { timeZone: 'Asia/Kolkata' })}"`,
  redact: {
    paths: [
      'password', 
      'token', 
      'secret', 
      'req.headers.cookie', 
      'req.headers.authorization', 
      'req.headers["x-internal-service-key"]', 
      'res.headers["set-cookie"]', 
      '*.pii', 
      'evidence.content'
    ],
    censor: '[REDACTED]'
  },
  transport: isDev ? {
    target: 'pino-pretty',
    options: {
      colorize: true,
      ignore: 'pid,hostname',
      translateTime: 'SYS:standard'
    }
  } : undefined,
  mixin() {
    const ctx = auditContextStorage.getStore();
    if (ctx && ctx.requestId) {
      return { requestId: ctx.requestId };
    }
    return {};
  }
});
