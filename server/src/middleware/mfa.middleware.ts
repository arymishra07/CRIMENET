import type { Request, Response, NextFunction } from 'express';
import { FRESH_CODE_NEEDED, gaveSecondFactorRecently, needsSecondFactor } from '../auth/session-rules.js';

/** A privileged action asks for a code given in the last few minutes. Mount after requireAuth. */
export async function requireStepUpMfa(req: Request, res: Response, next: NextFunction) {
  if (!req.session) {
    return res.status(401).json({ error: 'UNAUTHORIZED', message: 'Not authenticated.' });
  }
  const { session, user } = req.session;
  if (needsSecondFactor(user) && !gaveSecondFactorRecently(session, user)) {
    return res.status(403).json(FRESH_CODE_NEEDED);
  }
  next();
}
