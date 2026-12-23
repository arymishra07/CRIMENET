/** What an analyst may start and a forensic expert may write about a file, mounted beside the evidence routes under /api/evidence. */
import { Router } from 'express';
import type { Request } from 'express';
import { requirePermission } from '../auth/rbac.middleware.js';
import { sessionUser } from '../auth/session-user.js';
import { caseIdOfEvidence } from '../evidence/evidence-access.js';
import { opinionBody } from '../evidence/opinions/opinion.schemas.js';
import { opinionsOn, writeOpinion } from '../evidence/opinions/opinions.service.js';
import { startChecks } from '../evidence/start-checks.js';
import { noteAuditCase, withAudit } from '../middleware/audit.middleware.js';
import { requireAuth } from '../middleware/require-auth.middleware.js';
import { AppResponse } from '../types/app-response.js';
import { asyncHandler } from '../utils/async-handler.js';

export const evidenceChecksRouter = Router();
evidenceChecksRouter.use(requireAuth);

const fileOf = (req: Request) => req.params.id as string;
const ofFile = { caseResolver: (req: Request) => caseIdOfEvidence(fileOf(req)) };

evidenceChecksRouter.post('/:id/checks', withAudit('WRITE', 'evidence'), requirePermission('evidence', 'startCheck', ofFile), asyncHandler(async (req, res) => {
  noteAuditCase(req, (await startChecks(fileOf(req))).caseId);
  AppResponse.accepted(res, 'The checks were started. What they find waits for an officer to decide.', { evidenceId: fileOf(req) });
}));

evidenceChecksRouter.get('/:id/opinions', withAudit('READ', 'expert-opinion', fileOf), requirePermission('evidence', 'read', ofFile), asyncHandler(async (req, res) => {
  const { caseId, opinions } = await opinionsOn(fileOf(req));
  noteAuditCase(req, caseId);
  AppResponse.ok(res, 'Opinions on this file', opinions);
}));

evidenceChecksRouter.post('/:id/opinions', withAudit('WRITE', 'expert-opinion', fileOf), requirePermission('expertOpinion', 'write', ofFile), asyncHandler(async (req, res) => {
  const { caseId } = await writeOpinion(fileOf(req), sessionUser(req).id, opinionBody.parse(req.body ?? {}).opinion);
  noteAuditCase(req, caseId);
  AppResponse.created(res, 'The opinion is on record.', (await opinionsOn(fileOf(req))).opinions);
}));
