import type { Request, Response } from 'express';
import { asyncHandler } from '../utils/async-handler.js';
import { AppResponse } from '../types/app-response.js';
import { getHomeSummary } from './dashboard.service.js';
import { sessionUser } from '../auth/session-user.js';
import { audit } from '../audit/audit.service.js';
import { AuditAction, ActorType, Outcome } from '../generated/prisma/client.js';

export const getDashboardSummary = asyncHandler(async (req: Request, res: Response) => {
  const user = sessionUser(req);
  const summary = await getHomeSummary(user);

  // Audited as a read
  await audit.record({
    actorType: ActorType.USER,
    userId: user.id,
    action: AuditAction.READ,
    outcome: Outcome.SUCCESS,
    resourceType: 'dashboard',
    resourceId: 'summary',
    metadata: { role: user.role }
  });

  return AppResponse.ok(res, 'Dashboard summary retrieved', summary);
});
