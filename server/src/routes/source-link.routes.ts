/** Links between files of a case. A link is found only under the case it is stored in. */
import { Router } from 'express';
import type { Request } from 'express';
import { requirePermission } from '../auth/rbac.middleware.js';
import { reviewOf } from '../controllers/provenance.controller.js';
import { addSourceLink, getSourceLinks } from '../controllers/source-link.controller.js';
import { withAudit } from '../middleware/audit.middleware.js';
import { requireAuth } from '../middleware/require-auth.middleware.js';
import { caseIdOf } from '../provenance/review.service.js';
import { asyncHandler } from '../utils/async-handler.js';

export const sourceLinkRouter = Router();

sourceLinkRouter.use(requireAuth);

const ofPath = { caseResolver: async (req: Request) => req.params.caseId as string };
const ofLink = {
  caseResolver: async (req: Request) => {
    const caseId = await caseIdOf('relationship', req.params.id as string);
    return caseId === req.params.caseId ? caseId : undefined;
  },
};

sourceLinkRouter.get('/cases/:caseId/source-links', withAudit('READ', 'relationship'), requirePermission('evidence', 'read', ofPath), asyncHandler(getSourceLinks));
// A view-only assignment and emergency access hold no `update`.
sourceLinkRouter.post('/cases/:caseId/source-links', withAudit('WRITE', 'relationship'), requirePermission('case', 'update', ofPath), asyncHandler(addSourceLink));
sourceLinkRouter.post('/cases/:caseId/source-links/:id/reviews', withAudit('WRITE', 'relationship'), requirePermission('case', 'update', ofLink), asyncHandler(reviewOf('relationship')));
