import { withAudit } from '../middleware/audit.middleware.js';
import { Router } from 'express';
import { asyncHandler } from '../utils/async-handler.js';
import { requireAuth } from '../middleware/require-auth.middleware.js';
import { requireStepUpMfa } from '../middleware/mfa.middleware.js';
import { requirePermission } from '../auth/rbac.middleware.js';
import { approversOf } from '../auth/approvers.js';
import { sessionUser } from '../auth/session-user.js';
import { AppResponse } from '../types/app-response.js';
import {
  createCase,
  getCases,
  getCase,
  updateCase,
  archiveCase,
} from '../controllers/case.controller.js';
import { getOverview, addJournalEntry } from '../cases/case-overview.controller.js';
import { handleAddMember, handleListCandidates, handleRemoveMember } from '../cases/case-team.controller.js';

export const caseRouter = Router();

caseRouter.use(requireAuth);

caseRouter.post('/',
  withAudit('CASE_CREATE', 'case'),requirePermission('case', 'create'),
  asyncHandler(createCase),
);

caseRouter.get('/',
  withAudit('READ', 'case'),requirePermission('case', 'read'),
  asyncHandler(getCases),
);

caseRouter.get('/:id',
  withAudit('READ', 'case'),requirePermission('case', 'read', {
    caseResolver: (req) => Promise.resolve(req.params.id as string),
  }),
  asyncHandler(getCase),
);

caseRouter.patch('/:id',
  withAudit('CASE_UPDATE', 'case'),requirePermission('case', 'update', {
    caseResolver: (req) => Promise.resolve(req.params.id as string),
  }),
  asyncHandler(updateCase),
);

// Hard delete removed — cases are archived to preserve evidence chain of custody.
caseRouter.post('/:id/archive',
  withAudit('CASE_DELETE', 'case'),requirePermission('case', 'archive', {
    caseResolver: (req) => Promise.resolve(req.params.id as string),
  }),
  asyncHandler(archiveCase),
);

caseRouter.get('/:caseId/overview',
  withAudit('READ', 'case', (req) => req.params.caseId as string),
  requirePermission('case', 'read', {
    caseResolver: (req) => Promise.resolve(req.params.caseId as string),
  }),
  asyncHandler(getOverview),
);

// Who a waiting approval of this case could come from
caseRouter.get('/:caseId/approvers',
  withAudit('READ', 'case', (req) => req.params.caseId as string),
  requirePermission('case', 'read', {
    caseResolver: (req) => Promise.resolve(req.params.caseId as string),
  }),
  asyncHandler(async (req, res) => {
    AppResponse.ok(res, 'Who could approve', await approversOf(req.params.caseId as string, sessionUser(req).id));
  }),
);

// ── Case team ────────────────────────────────────────────────────────────────
const mayAssign = requirePermission('case', 'assign', {
  caseResolver: (req) => Promise.resolve(req.params.caseId as string),
});

caseRouter.get('/:caseId/team/candidates', mayAssign, asyncHandler(handleListCandidates));
caseRouter.post('/:caseId/team', mayAssign, requireStepUpMfa, asyncHandler(handleAddMember));
caseRouter.delete('/:caseId/team/:userId', mayAssign, asyncHandler(handleRemoveMember));

caseRouter.post('/:caseId/journal',
  withAudit('CASE_UPDATE', 'case-journal'),
  requirePermission('case', 'update', {
    caseResolver: (req) => Promise.resolve(req.params.caseId as string),
  }),
  asyncHandler(addJournalEntry),
);
