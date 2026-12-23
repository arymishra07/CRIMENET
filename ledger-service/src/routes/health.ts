import type { RequestHandler } from 'express';
import type { Pool } from 'pg';

/** Less than those who ask are ready to wait. A database that has gone away can take a minute to fail. */
const LIMIT_MS = 2500;

/** Before authentication: the container health check carries no key and learns nothing but yes or no. */
export function healthCheck(pool: Pick<Pool, 'query'>): RequestHandler {
  return async (_req, res) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const tooLate = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('no answer in time')), LIMIT_MS); });
      await Promise.race([pool.query('SELECT 1'), tooLate]);
      res.json({ ok: true });
    } catch (err: any) {
      console.error('[ledger] Health check failed:', err.message);
      res.status(503).json({ ok: false });
    } finally {
      clearTimeout(timer);
    }
  };
}
