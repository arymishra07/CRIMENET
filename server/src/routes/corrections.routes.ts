/** Corrections of values that were read, and the answers of a second officer. The case is always the stored one. */
import { Router } from 'express';
import type { Request } from 'express';
import { requirePermission } from '../auth/rbac.middleware.js';
import {
  getCorrections, postContest, postContestAnswer, postCorrection, postCorrectionAnswer, postDecisionAnswer, postWithdrawal,
} from '../controllers/corrections.controller.js';
import { withAudit } from '../middleware/audit.middleware.js';
import { requireAuth } from '../middleware/require-auth.middleware.js';
import { caseIdOf } from '../provenance/review.service.js';
import { caseIdOfReview } from '../provenance/second-review.service.js';
import { asyncHandler } from '../utils/async-handler.js';

export const correctionsRouter = Router();

correctionsRouter.use(requireAuth);

const ofPath = { caseResolver: async (req: Request) => req.params.caseId as string };
const ofClaim = { caseResolver: (req: Request) => caseIdOf('claim', req.params.id as string) };
const ofFinding = { caseResolver: (req: Request) => caseIdOf('finding', req.params.id as string) };
const ofReview = { caseResolver: (req: Request) => caseIdOfReview(req.params.id as string) };

correctionsRouter.get('/cases/:caseId/corrections', withAudit('READ', 'claim'), requirePermission('evidence', 'read', ofPath), asyncHandler(getCorrections));

// The same right as for a decision. It is asked for again at every step, because it can end in between.
correctionsRouter.post('/claims/:id/corrections', withAudit('WRITE', 'claim'), requirePermission('case', 'update', ofClaim), asyncHandler(postCorrection));
correctionsRouter.post('/corrections/:id/withdraw', withAudit('WRITE', 'claim'), requirePermission('case', 'update', ofClaim), asyncHandler(postWithdrawal));
correctionsRouter.post('/corrections/:id/second-review', withAudit('WRITE', 'claim'), requirePermission('case', 'update', ofClaim), asyncHandler(postCorrectionAnswer));
correctionsRouter.post('/findings/:id/contests', withAudit('WRITE', 'finding'), requirePermission('case', 'update', ofFinding), asyncHandler(postContest));
correctionsRouter.post('/contests/:id/second-review', withAudit('WRITE', 'claim'), requirePermission('case', 'update', ofClaim), asyncHandler(postContestAnswer));
correctionsRouter.post('/reviews/:id/second-review', withAudit('WRITE', 'finding'), requirePermission('case', 'update', ofReview), asyncHandler(postDecisionAnswer));
