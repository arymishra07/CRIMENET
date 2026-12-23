/**
 * The audit entry for a refused permission that nothing else has recorded (see `denial-marks.ts`).
 * Nothing personal goes into it.
 */
import type { Request } from 'express';
import { audit } from './audit.service.js';
import type { DenialContext } from './denial-marks.js';
import { logger } from '../utils/logger.js';

export async function recordDenial(req: Request, context: DenialContext = {}): Promise<void> {
  const userId = (req as { session?: { user?: { id?: string } } }).session?.user?.id;
  if (!userId) return;
  await audit
    .record({
      action: 'PERMISSION_DENIED',
      actorType: 'USER',
      outcome: 'DENIED',
      userId,
      caseId: context.caseId,
      resourceType: context.resourceType ?? 'route',
      resourceId: context.resourceId,
      // The path only: a query string can carry a name or a number.
      metadata: { method: req.method, route: req.originalUrl.split('?')[0], attempted: context.attempted },
    })
    // The request is refused either way.
    .catch((err) => logger.error(err, '[audit] a refusal could not be recorded'));
}
