import { Router } from 'express';
import { asyncHandler } from '../utils/async-handler.js';
import { requireAuth } from '../middleware/require-auth.middleware.js';
import { requireStepUpMfa } from '../middleware/mfa.middleware.js';
import { requirePermission } from '../auth/rbac.middleware.js';
import { withAudit } from '../middleware/audit.middleware.js';
import * as entityResolutionController from '../controllers/entity-resolution.controller.js';
import prisma from '../lib/db.js';

export const entityResolutionRouter = Router();

entityResolutionRouter.use(requireAuth);

entityResolutionRouter.get('/candidates',
  withAudit('READ', 'entity-resolution'),
  requirePermission('entityResolution', 'read'),
  asyncHandler(entityResolutionController.listCandidates),
);

entityResolutionRouter.get('/candidates/:id',
  withAudit('READ', 'entity-resolution'),
  requirePermission('entityResolution', 'read'),
  asyncHandler(entityResolutionController.getCandidate),
);

entityResolutionRouter.get('/cases/:caseId/name-links',
  withAudit('READ', 'entity-resolution'),
  requirePermission('entityResolution', 'read'),
  asyncHandler(entityResolutionController.listOldNameLinks),
);

async function candidateCaseResolver(req: any): Promise<string | null> {
  const id = req.params.id as string;
  const candidate = await prisma.entityResolutionCandidate.findUnique({
    where: { id },
    select: { caseId: true },
  });
  return candidate?.caseId ?? null;
}

entityResolutionRouter.post('/candidates/:id/confirm',
  withAudit('WRITE', 'entity-resolution'),
  requirePermission('entityResolution', 'decide', { caseResolver: candidateCaseResolver }),
  asyncHandler(entityResolutionController.confirmCandidate),
);

entityResolutionRouter.post('/candidates/:id/reject',
  withAudit('WRITE', 'entity-resolution'),
  requirePermission('entityResolution', 'decide', { caseResolver: candidateCaseResolver }),
  asyncHandler(entityResolutionController.rejectCandidate),
);

entityResolutionRouter.post('/candidates/bulk-reject',
  withAudit('WRITE', 'entity-resolution'),
  requirePermission('entityResolution', 'decide'),
  asyncHandler(entityResolutionController.bulkReject),
);

entityResolutionRouter.post('/merges/:id/undo',
  withAudit('WRITE', 'entity-resolution'),
  requirePermission('entityResolution', 'unmerge'),
  requireStepUpMfa,
  asyncHandler(entityResolutionController.undoMerge),
);
