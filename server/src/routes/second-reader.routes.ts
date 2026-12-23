/** The optional second reader: on a file (/api/evidence/:id/second-reader), and its approval and spending (/api/second-reader). */
import { Router } from 'express';
import { requirePermission } from '../auth/rbac.middleware.js';
import { sessionUser } from '../auth/session-user.js';
import { caseIdOfEvidence } from '../evidence/evidence-access.js';
import { noteAuditCase, withAudit } from '../middleware/audit.middleware.js';
import { requireStepUpMfa } from '../middleware/mfa.middleware.js';
import { requireAuth } from '../middleware/require-auth.middleware.js';
import { askAboutBill } from '../second-reader/bill-fields.js';
import { askAboutField } from '../second-reader/fir-fields.js';
import { approvalBody, askBody } from '../second-reader/second-reader.schemas.js';
import { recordApproval, secondReaderStatus, secondReaderView, withdrawApproval } from '../second-reader/view.service.js';
import { AppError } from '../types/app-error.js';
import { AppResponse } from '../types/app-response.js';
import { asyncHandler } from '../utils/async-handler.js';

export const secondReaderFileRouter = Router();
export const secondReaderRouter = Router();
secondReaderFileRouter.use(requireAuth);
secondReaderRouter.use(requireAuth);

const ofFile = { caseResolver: (req: { params: Record<string, unknown> }) => caseIdOfEvidence(req.params.id as string) };

secondReaderFileRouter.get('/:id/second-reader',
  withAudit('READ', 'evidence'),
  requirePermission('evidence', 'read', ofFile),
  asyncHandler(async (req, res) => {
    const id = req.params.id as string;
    noteAuditCase(req, (await caseIdOfEvidence(id)) ?? '');
    AppResponse.ok(res, 'Second reader', await secondReaderView(id));
  }),
);

// Whoever may change the case. It spends money and sends something out, so reading alone is not enough.
secondReaderFileRouter.post('/:id/second-reader',
  withAudit('WRITE', 'evidence'),
  requirePermission('case', 'update', ofFile),
  asyncHandler(async (req, res) => {
    const evidenceFileId = req.params.id as string;
    const body = askBody.parse(req.body);
    const caseId = await caseIdOfEvidence(evidenceFileId);
    if (!caseId) throw AppError.notFound(404, 'Evidence not found');
    noteAuditCase(req, caseId);
    const who = { caseId, evidenceFileId, officerId: sessionUser(req).id };
    if (body.part === 'fir-fields') await askAboutField({ ...who, ...body });
    else await askAboutBill({ ...who, ...body });
    AppResponse.ok(res, 'The second reader has answered', await secondReaderView(evidenceFileId));
  }),
);

const configure = requirePermission('system', 'config');

secondReaderRouter.get('/', withAudit('READ', 'second_reader'), configure, asyncHandler(async (_req, res) => {
  AppResponse.ok(res, 'Second reader', await secondReaderStatus());
}));

secondReaderRouter.post('/approval', withAudit('WRITE', 'second_reader'), requireStepUpMfa, configure, asyncHandler(async (req, res) => {
  await recordApproval(sessionUser(req).id, approvalBody.parse(req.body));
  AppResponse.created(res, 'The approval is on record', await secondReaderStatus());
}));

secondReaderRouter.post('/approval/withdraw', withAudit('WRITE', 'second_reader'), requireStepUpMfa, configure, asyncHandler(async (req, res) => {
  await withdrawApproval(sessionUser(req).id);
  AppResponse.ok(res, 'The approval was withdrawn. Nothing is sent any more.', await secondReaderStatus());
}));
