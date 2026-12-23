/** Claims, findings and the decisions on them. The case is always the one the record is stored under. */
import { Router } from 'express';
import type { Request } from 'express';
import { requirePermission } from '../auth/rbac.middleware.js';
import { getClaims, getFindings, getOneClaim, getOneFinding, reviewOf } from '../controllers/provenance.controller.js';
import { withAudit } from '../middleware/audit.middleware.js';
import { requireAuth } from '../middleware/require-auth.middleware.js';
import { caseIdOf } from '../provenance/review.service.js';
import { asyncHandler } from '../utils/async-handler.js';

export const provenanceRouter = Router();

provenanceRouter.use(requireAuth);

const ofPath = { caseResolver: async (req: Request) => req.params.caseId as string };
const ofClaim = { caseResolver: (req: Request) => caseIdOf('claim', req.params.id as string) };
const ofFinding = { caseResolver: (req: Request) => caseIdOf('finding', req.params.id as string) };

provenanceRouter.get('/cases/:caseId/claims', withAudit('READ', 'claim'), requirePermission('evidence', 'read', ofPath), asyncHandler(getClaims));
provenanceRouter.get('/cases/:caseId/findings', withAudit('READ', 'finding'), requirePermission('evidence', 'read', ofPath), asyncHandler(getFindings));
provenanceRouter.get('/claims/:id', withAudit('READ', 'claim'), requirePermission('evidence', 'read', ofClaim), asyncHandler(getOneClaim));
provenanceRouter.get('/findings/:id', withAudit('READ', 'finding'), requirePermission('evidence', 'read', ofFinding), asyncHandler(getOneFinding));

// A view-only assignment and emergency access hold no `update`, so neither can decide.
provenanceRouter.post('/claims/:id/reviews', withAudit('WRITE', 'claim'), requirePermission('case', 'update', ofClaim), asyncHandler(reviewOf('claim')));
provenanceRouter.post('/findings/:id/reviews', withAudit('WRITE', 'finding'), requirePermission('case', 'update', ofFinding), asyncHandler(reviewOf('finding')));
