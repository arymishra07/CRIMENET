import { AsyncLocalStorage } from 'node:async_hooks';
import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';

export interface AuditContext {
  requestId: string;
  sessionId?: string;
  userId?: string;
  ipAddress?: string;
  userAgent?: string;
  /** Set once something that changes state has been written to the audit log for this request. */
  writeRecorded?: boolean;
}

export const auditContextStorage = new AsyncLocalStorage<AuditContext>();

export function auditContextMiddleware(req: Request, res: Response, next: NextFunction) {
  const requestId = crypto.randomUUID();
  res.setHeader('X-Request-Id', requestId);

  const context: AuditContext = {
    requestId,
    // sessionId, userId are not populated until Better Auth middleware runs
    // so we'll have to grab them dynamically from req or populate them here if possible.
    // However, since we store the context in ASL, we can't easily mutate it later unless we store an object reference.
    ipAddress: req.ip || req.socket.remoteAddress,
    userAgent: req.get('User-Agent'),
  };

  // Provide a way to update the context after auth has run
  (req as any).auditContext = context;

  auditContextStorage.run(context, () => {
    next();
  });
}