import { Router } from 'express';
import { requireAuth } from '../middleware/require-auth.middleware.js';
import { requirePermission } from '../auth/rbac.middleware.js';
import { requireStepUpMfa } from '../middleware/mfa.middleware.js';
import { asyncHandler } from '../utils/async-handler.js';
import { unmaskController } from '../sensitive/unmask.controller.js';
import prisma from '../lib/db.js';
import { AppError } from '../types/app-error.js';

export const unmaskRouter = Router();

unmaskRouter.use(requireAuth);

unmaskRouter.post(
  '/',
  requireStepUpMfa,
  requirePermission('person', 'viewSensitive', {
    // Case comes from the target PersonCase row, not from a client-supplied caseId.
    caseResolver: async (req) => {
      const personCaseId = typeof req.body?.personCaseId === 'string' ? req.body.personCaseId : undefined;
      if (!personCaseId) throw AppError.badRequest(400, 'personCaseId is required');
      const pc = await prisma.personCase.findUnique({ where: { id: personCaseId }, select: { caseId: true } });
      if (!pc) throw AppError.notFound(404, 'PersonCase not found');
      return pc.caseId;
    },
  }),
  asyncHandler(unmaskController.unmaskPerson)
);
