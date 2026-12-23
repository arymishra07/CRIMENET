/** The time between a file's making and its upload, mounted beside the evidence routes under /api/evidence. */
import { Router } from 'express';
import { requirePermission } from '../auth/rbac.middleware.js';
import { sessionUser } from '../auth/session-user.js';
import { caseIdOfEvidence } from '../evidence/evidence-access.js';
import { collectionBody, explanationBody } from '../evidence/times/times.schemas.js';
import { answered, explainTimes, stateCollection, timesOf } from '../evidence/times/times.service.js';
import { noteAuditCase, withAudit } from '../middleware/audit.middleware.js';
import { requireAuth } from '../middleware/require-auth.middleware.js';
import { AppResponse } from '../types/app-response.js';
import { asyncHandler } from '../utils/async-handler.js';

export const fileTimesRouter = Router();
fileTimesRouter.use(requireAuth);

const ofFile = { caseResolver: (req: { params: Record<string, unknown> }) => caseIdOfEvidence(req.params.id as string) };

fileTimesRouter.get('/:id/times',
  withAudit('READ', 'evidence'),
  requirePermission('evidence', 'read', ofFile),
  asyncHandler(async (req, res) => {
    const view = await timesOf(req.params.id as string);
    noteAuditCase(req, view.caseId);
    AppResponse.ok(res, 'Times retrieved', await answered(view));
  }),
);

fileTimesRouter.post('/:id/collection',
  withAudit('WRITE', 'evidence'),
  requirePermission('evidence', 'upload', ofFile),
  asyncHandler(async (req, res) => {
    const given = collectionBody.parse(req.body);
    AppResponse.created(res, 'Recorded', await stateCollection(req.params.id as string, sessionUser(req).id, given));
  }),
);

fileTimesRouter.post('/:id/time-explanations',
  withAudit('WRITE', 'evidence'),
  requirePermission('evidence', 'upload', ofFile),
  asyncHandler(async (req, res) => {
    const { explanation } = explanationBody.parse(req.body);
    AppResponse.created(res, 'Recorded', await explainTimes(req.params.id as string, sessionUser(req).id, explanation));
  }),
);
