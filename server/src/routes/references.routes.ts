/** Answers of agencies that an officer brought in, and comparisons with them. */
import { Router } from 'express';
import type { Request } from 'express';
import { requirePermission } from '../auth/rbac.middleware.js';
import { addReference, compareWithReference, getReferences } from '../controllers/references.controller.js';
import { withAudit } from '../middleware/audit.middleware.js';
import { requireAuth } from '../middleware/require-auth.middleware.js';
import { asyncHandler } from '../utils/async-handler.js';

export const referencesRouter = Router();

referencesRouter.use(requireAuth);

// The service takes only files that are stored under this case.
const ofPath = { caseResolver: async (req: Request) => req.params.caseId as string };

referencesRouter.get('/cases/:caseId/authorised-references', withAudit('READ', 'claim'), requirePermission('case', 'read', ofPath), asyncHandler(getReferences));
referencesRouter.post('/cases/:caseId/authorised-references', withAudit('WRITE', 'claim'), requirePermission('case', 'update', ofPath), asyncHandler(addReference));
referencesRouter.post('/cases/:caseId/reference-checks', withAudit('WRITE', 'finding'), requirePermission('case', 'startCheck', ofPath), asyncHandler(compareWithReference));
