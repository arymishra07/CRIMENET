/** Exact comparisons of amounts in the files of a case. The results are read with the other findings. */
import { Router } from 'express';
import type { Request } from 'express';
import { requirePermission } from '../auth/rbac.middleware.js';
import { compareAmounts, setAuthority } from '../controllers/finance.controller.js';
import { withAudit } from '../middleware/audit.middleware.js';
import { requireAuth } from '../middleware/require-auth.middleware.js';
import { asyncHandler } from '../utils/async-handler.js';

export const financeRouter = Router();

financeRouter.use(requireAuth);

// The services take only files that are stored under this case. A view-only assignment and emergency access hold no `startCheck` and no `update`.
const ofPath = { caseResolver: async (req: Request) => req.params.caseId as string };

financeRouter.post('/cases/:caseId/financial-comparisons', withAudit('WRITE', 'finding'), requirePermission('case', 'startCheck', ofPath), asyncHandler(compareAmounts));
financeRouter.post('/cases/:caseId/evidence/:evidenceFileId/authority', withAudit('WRITE', 'claim'), requirePermission('case', 'update', ofPath), asyncHandler(setAuthority));
