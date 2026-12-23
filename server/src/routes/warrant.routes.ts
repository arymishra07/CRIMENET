import { withAudit } from '../middleware/audit.middleware.js';
import { Router, type Request } from 'express';
import { asyncHandler } from '../utils/async-handler.js';
import { requireAuth } from '../middleware/require-auth.middleware.js';
import { requireStepUpMfa } from '../middleware/mfa.middleware.js';
import { requirePermission } from '../auth/rbac.middleware.js';
import * as warrantController from '../controllers/warrant.controller.js';
import { AppError } from '../types/app-error.js';
import prisma from '../lib/db.js';

export const warrantRouter = Router();

/** A new request is judged against the case it names; a decision against the warrant's own case. */
const requestedCase = async (req: Request) => {
  const caseId = req.body?.caseId;
  if (typeof caseId !== 'string' || !caseId) throw AppError.badRequest(400, 'caseId is required');
  return caseId;
};
const warrantCase = async (req: Request) => {
  const warrant = await prisma.warrantRequest.findUnique({
    where: { id: String(req.params.id) },
    select: { caseId: true },
  });
  return warrant?.caseId;
};

warrantRouter.use(requireAuth);

// GET /api/warrants?caseId=&status= — list warrants
warrantRouter.get('/',
  withAudit('READ', 'warrant'),
  requirePermission('warrant', 'read', {
    // The list is case-scoped: caseId is mandatory and access-checked (no system-wide listing).
    caseResolver: async (req) => {
      const caseId = typeof req.query.caseId === 'string' ? req.query.caseId : undefined;
      if (!caseId) throw AppError.badRequest(400, 'caseId query parameter is required');
      return caseId;
    },
  }),
  asyncHandler(warrantController.listWarrants),
);

// POST /api/warrants — request a new warrant
warrantRouter.post('/',
  withAudit('WARRANT_ESCALATION', 'warrant'),
  requirePermission('warrant', 'request', { caseResolver: requestedCase }),
  asyncHandler(warrantController.requestWarrant),
);

// POST /api/warrants/:id/approve — approve a warrant (SUPERVISOR or higher)
warrantRouter.post('/:id/approve',
  withAudit('WARRANT_APPROVE', 'warrant'),
  requirePermission('warrant', 'approve', { caseResolver: warrantCase }),
  requireStepUpMfa,
  asyncHandler(warrantController.approveWarrant),
);

// POST /api/warrants/:id/reject — reject a warrant (SUPERVISOR or higher)
warrantRouter.post('/:id/reject',
  withAudit('WARRANT_REJECT', 'warrant'),
  requirePermission('warrant', 'approve', { caseResolver: warrantCase }),
  asyncHandler(warrantController.rejectWarrant),
);

// POST /api/warrants/:id/revoke — revoke an active warrant
warrantRouter.post('/:id/revoke',
  withAudit('WRITE', 'warrant'),
  requirePermission('warrant', 'approve', { caseResolver: warrantCase }),
  asyncHandler(warrantController.revokeWarrant),
);