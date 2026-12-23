import type { Request, Response, NextFunction } from 'express';
import { env } from '../env.js';

export function enforceSessionIdleTimeout(req: Request, res: Response, next: NextFunction) {
  if (!req.session) {
    return next();
  }

  const session = req.session.session;
  const idleMs = Date.now() - new Date(session.updatedAt).getTime();
  const maxIdleMs = env.SESSION_IDLE_MINUTES * 60 * 1000;

  if (idleMs > maxIdleMs) {
    return res.status(401).json({ error: 'SESSION_IDLE_TIMEOUT', message: 'Session expired due to inactivity.' });
  }

  next();
}
