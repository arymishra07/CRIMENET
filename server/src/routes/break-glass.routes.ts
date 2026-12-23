/**
 * Emergency access.
 *
 * GET  /api/access/break-glass              Records to review (supervisor, audit cell)
 * POST /api/access/break-glass              Take view-only access for four hours
 * POST /api/access/break-glass/:id/review   Record the supervisor's verdict
 */
import { Router } from 'express';
import { asyncHandler } from '../utils/async-handler.js';
import { requireAuth } from '../middleware/require-auth.middleware.js';
import { withAudit } from '../middleware/audit.middleware.js';
import { requirePermission } from '../auth/rbac.middleware.js';
import { requireStepUpMfa } from '../middleware/mfa.middleware.js';
import { AppResponse } from '../types/app-response.js';
import { invokeBreakGlassSchema, reviewBreakGlassSchema } from '../access/break-glass.schemas.js';
import { invokeBreakGlass, listBreakGlass, reviewBreakGlass } from '../access/break-glass.service.js';
import type { CaseUser } from '../auth/case-access.service.js';
import type { Role } from '../auth/policy/types.js';
import type { Request } from 'express';

export const breakGlassRouter = Router();

breakGlassRouter.use(requireAuth);

function caller(req: Request): CaseUser {
  const user = req.session!.user;
  return {
    id: user.id,
    role: user.role as Role,
    policeStationId: (user as { policeStationId?: string | null }).policeStationId,
  };
}

breakGlassRouter.get('/',
  withAudit('READ', 'break_glass'),
  requirePermission('auditLog', 'read'),
  asyncHandler(async (req, res) => {
    const reviews = await listBreakGlass(caller(req));
    return AppResponse.ok(res, 'Emergency access records', { reviews });
  }),
);

breakGlassRouter.post('/',
  withAudit('ACCESS_BREAK_GLASS', 'case'),
  requirePermission('accessRequest', 'write'),
  requireStepUpMfa,
  asyncHandler(async (req, res) => {
    const { caseId, reason } = invokeBreakGlassSchema.parse(req.body);
    const grant = await invokeBreakGlass(caller(req), caseId, reason);
    return AppResponse.created(res, 'Emergency access granted: view only, four hours', grant);
  }),
);

breakGlassRouter.post('/:id/review',
  withAudit('ACCESS_DECIDED', 'break_glass', (req) => String(req.params.id)),
  requirePermission('accessRequest', 'write'),
  asyncHandler(async (req, res) => {
    const { verdict, reason } = reviewBreakGlassSchema.parse(req.body);
    await reviewBreakGlass(caller(req), String(req.params.id), verdict, reason);
    return AppResponse.ok(res, 'Verdict recorded');
  }),
);
