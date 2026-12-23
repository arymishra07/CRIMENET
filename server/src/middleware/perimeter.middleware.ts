import type { Request, Response, NextFunction } from 'express';
import { env } from '../env.js';
import { RateLimiterMemory } from 'rate-limiter-flexible';

const WINDOW_SECONDS = 15 * 60;

/** A whole police station can sit behind one address, so this is only a ceiling against floods. */
export const addressLimiter = new RateLimiterMemory({ points: 6000, duration: WINDOW_SECONDS });

/** What one signed-in officer may ask for. */
export const userLimiter = new RateLimiterMemory({ points: 1500, duration: WINDOW_SECONDS });

/** Stricter, per officer: questions to the language model, face search and case export. */
export const sensitiveLimiter = new RateLimiterMemory({ points: 50, duration: WINDOW_SECONDS });

async function within(limiter: RateLimiterMemory, key: string): Promise<boolean> {
  try {
    await limiter.consume(key);
    return true;
  } catch {
    return false;
  }
}

function refuse(res: Response, message: string): void {
  res.status(429).json({ error: 'TOO_MANY_REQUESTS', message });
}

/** Job-runner callbacks are signed and arrive in bursts; health checks must always answer. */
const UNCOUNTED = /^\/(api\/inngest|api\/health|healthz|readyz)(\/|$)/;

export async function rateLimitGlobal(req: Request, res: Response, next: NextFunction) {
  if (UNCOUNTED.test(req.path) || (await within(addressLimiter, req.ip || 'unknown'))) return next();
  refuse(res, 'Too many requests from this network. Wait a few minutes.');
}

/** Called by requireAuth once it knows who is asking. */
export async function allowUser(userId: string, res: Response): Promise<boolean> {
  if (await within(userLimiter, userId)) return true;
  refuse(res, 'You have sent too many requests. Wait a few minutes.');
  return false;
}

/** Mount after requireAuth. */
export async function rateLimitSensitive(req: Request, res: Response, next: NextFunction) {
  if (await within(sensitiveLimiter, req.session.user.id)) return next();
  refuse(res, 'Too many of these requests. Wait a few minutes.');
}

/** Reading or ending your own session is not a sign-in attempt. Paths are relative to /api/auth. */
export function isSessionUpkeep(req: Pick<Request, 'method' | 'path'>): boolean {
  return (req.method === 'GET' && req.path === '/get-session') || req.path === '/sign-out';
}

export function validateOrigin(req: Request, res: Response, next: NextFunction) {
  // Enforce Sec-Fetch-Site for cross-site requests if available
  const secFetchSite = req.headers['sec-fetch-site'];
  if (secFetchSite === 'cross-site') {
    // Only allow CORS origins
    const origin = req.headers.origin;
    if (origin && !env.CORS_ORIGINS.split(',').map((o) => o.trim()).includes(origin)) {
      return res.status(403).json({ error: 'FORBIDDEN', message: 'Invalid origin.' });
    }
  }

  next();
}
