import type { Request, Response, NextFunction, RequestHandler } from 'express';
import { audit } from '../audit/audit.service.js';
import { isReadAction } from '../audit/read-actions.js';
import { auditContextStorage } from './audit-context.middleware.js';
import { logger } from '../utils/logger.js';
import type { AuditAction, ActorType } from '../generated/prisma/client.js';

interface RouteEvent {
  action: AuditAction;
  resourceType: string;
  resourceId?: string;
  caseId?: string;
}

/** A handler that has looked the resource up says which case it belongs to. */
export function noteAuditCase(req: Request, caseId: string): void {
  const event = (req as { auditEvent?: RouteEvent }).auditEvent;
  if (event) event.caseId = caseId;
}

/** Only a real string: an array in the query, or the text "undefined", is not a case. */
function namedCase(...values: unknown[]): string | undefined {
  return values.find((v): v is string => typeof v === 'string' && v !== '' && v !== 'undefined' && v !== 'null');
}

/**
 * Written when the response is over, so the outcome is the real one: logging a read on the way in
 * recorded SUCCESS for requests that were then refused. Refusals and failures are the error
 * handler's to record. A change that wrote its own, fuller entry is left to it.
 */
function recordWhenDone(req: Request, res: Response, event: RouteEvent): void {
  const context = auditContextStorage.getStore();
  const reading = isReadAction(event.action);
  res.once('close', () => {
    if (res.statusCode >= 400 || (!reading && context?.writeRecorded)) return;
    const id = typeof req.params.id === 'string' ? req.params.id : undefined;
    const write = () =>
      audit.record({
        ...event,
        resourceId: event.resourceId ?? id,
        caseId: event.caseId ?? (event.resourceType === 'case' ? id : undefined),
        actorType: 'USER',
        outcome: 'SUCCESS',
        userId: (req as any).session?.user?.id,
        metadata: { method: req.method, route: `${req.baseUrl}${req.route?.path ?? ''}` },
      });
    const done = context ? auditContextStorage.run(context, write) : write();
    done.catch((err) => logger.error(err, '[audit] A completed request could not be recorded'));
  });
}

export function withAudit(
  action: AuditAction,
  resourceTypeResolver: string | ((req: Request) => string),
  resourceIdResolver?: string | ((req: Request) => string | undefined)
) {
  const mw: RequestHandler = (req, res, next) => {
    try {
      const resourceType = typeof resourceTypeResolver === 'function' ? resourceTypeResolver(req) : resourceTypeResolver;
      const resourceId = resourceIdResolver 
        ? (typeof resourceIdResolver === 'function' ? resourceIdResolver(req) : resourceIdResolver)
        : undefined;

      const caseId = namedCase(req.params.caseId, req.body?.caseId, req.query?.caseId);

      // One object, shared: the error handler reads it, and a handler may add the case.
      const event: RouteEvent = { action, resourceType, resourceId, caseId };
      (req as any).auditEvent = event;
      recordWhenDone(req, res, event);

      next();
    } catch (e) {
      next(e);
    }
  };

  (mw as any).__auditAction = action;
  return mw;
}