/** Changes made without the application: what is known about each, and the two people who look. Nothing here repairs a file. */
import { Router } from 'express';
import type { Request } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../utils/async-handler.js';
import { requireAuth } from '../middleware/require-auth.middleware.js';
import { requirePermission } from '../auth/rbac.middleware.js';
import { noteAuditCase, withAudit } from '../middleware/audit.middleware.js';
import { requireStepUpMfa } from '../middleware/mfa.middleware.js';
import { sessionUser } from '../auth/session-user.js';
import { AppResponse } from '../types/app-response.js';
import { recordingState } from '../direct-access/accounts.js';
import { lookBody } from '../direct-access/direct-access.schemas.js';
import { bothLooked, closeChange, noteLook } from '../direct-access/incidents.js';
import { listChanges, readChange, shownTo } from '../direct-access/report.js';
import { checkStoredFile } from '../direct-access/stored-check.js';

export const directAccessRouter = Router();

const idOf = (req: Request) => String(req.params.id);
const listQuery = z.object({ state: z.enum(['OPEN', 'CLOSED']).default('OPEN'), evidenceFileId: z.string().min(1).optional(), caseId: z.string().min(1).optional() });

directAccessRouter.get('/state', withAudit('READ', 'outside_change'), requireAuth, requirePermission('outsideChange', 'read'), asyncHandler(async (_req, res) => {
  AppResponse.ok(res, 'State of recording', await recordingState());
}));

// Who sees which of them, and how much of each, is in direct-access/report.ts.
directAccessRouter.get('/changes', withAudit('READ', 'outside_change'), requireAuth, requirePermission('outsideChange', 'read'), asyncHandler(async (req, res) => {
  const { state, evidenceFileId, caseId } = listQuery.parse(req.query);
  const user = sessionUser(req);
  const changes = await listChanges(user, { state, ...(evidenceFileId ? { evidenceFileId } : {}), ...(caseId ? { caseId } : {}) });
  AppResponse.ok(res, 'Changes outside the application', changes.map((change) => shownTo(user, change)));
}));

directAccessRouter.get('/changes/:id', withAudit('READ', 'outside_change'), requireAuth, requirePermission('outsideChange', 'read'), asyncHandler(async (req, res) => {
  const user = sessionUser(req);
  const report = await readChange(idOf(req), user);
  if (report.caseId) noteAuditCase(req, report.caseId);
  AppResponse.ok(res, 'Change outside the application', shownTo(user, report));
}));

directAccessRouter.post('/changes/:id/look', withAudit('WRITE', 'outside_change'), requireAuth, requireStepUpMfa, requirePermission('auditLog', 'read'), asyncHandler(async (req, res) => {
  const { note } = lookBody.parse(req.body);
  const user = sessionUser(req);
  await readChange(idOf(req), user);
  const change = await noteLook(idOf(req), user, note);
  // The file is hashed once more: only a right file is unlocked. The other kinds have nothing to compare with.
  if (change.evidenceFileId) await checkStoredFile(change.evidenceFileId);
  else if (bothLooked(change)) await closeChange(change.id);
  AppResponse.ok(res, 'Written down', await readChange(idOf(req), user));
}));
