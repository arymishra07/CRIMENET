/** Lets only our own server in: by the present key and, while it is being changed, also by the one before. */
import { createHash, timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

/** Digests have one length, so the comparison takes the same time whatever was sent. */
const digest = (key: string) => createHash('sha256').update(key).digest();

export function requireServiceKey(present: string, previous?: string) {
  const accepted = [present, previous].filter((key): key is string => Boolean(key)).map(digest);
  return (req: Request, res: Response, next: NextFunction) => {
    const sent = digest(req.get('x-internal-service-key') ?? '');
    // Every key is compared, so the time does not tell which one was right.
    const right = accepted.filter((key) => timingSafeEqual(sent, key)).length > 0;
    if (right) return next();
    return res.status(401).json({ error: 'Unauthorized' });
  };
}
