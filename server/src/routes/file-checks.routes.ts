/** The checks of one file beside each other. Only read: nothing is checked, decided or stored here. */
import { Router } from 'express';
import type { Request } from 'express';
import { requirePermission } from '../auth/rbac.middleware.js';
import { fileChecksQuery } from '../evidence/checks/checks.schemas.js';
import { checksOf } from '../evidence/checks/file-checks.service.js';
import { withAudit } from '../middleware/audit.middleware.js';
import { requireAuth } from '../middleware/require-auth.middleware.js';
import { AppResponse } from '../types/app-response.js';
import { asyncHandler } from '../utils/async-handler.js';

export const fileChecksRouter = Router();
fileChecksRouter.use(requireAuth);

const ofPath = { caseResolver: async (req: Request) => req.params.caseId as string };

// By case, as the page of the file is for its officers. Who holds access to one file only is told nothing that was read out of it.
fileChecksRouter.get('/cases/:caseId/evidence/:evidenceFileId/checks',
  withAudit('READ', 'evidence'),
  requirePermission('evidence', 'read', ofPath),
  asyncHandler(async (req, res) => {
    const { accepting } = fileChecksQuery.parse(req.query);
    AppResponse.ok(res, 'Checks retrieved', await checksOf(req.params.caseId as string, req.params.evidenceFileId as string, accepting));
  }),
);
