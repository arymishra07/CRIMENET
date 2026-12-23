/** Court erasures: requests, approvals and a rehearsal. No route removes anything. */
import { Router } from 'express';
import type { Request } from 'express';
import { asyncHandler } from '../utils/async-handler.js';
import { requireAuth } from '../middleware/require-auth.middleware.js';
import { requirePermission } from '../auth/rbac.middleware.js';
import { noteAuditCase, withAudit } from '../middleware/audit.middleware.js';
import { requestErasure, approveErasure, executeErasure, refuseErasure, withdrawErasure } from '../ops/erasure.service.js';
import { closeBody, erasureRequestBody, finishBody, inventoryBody, rehearsalBody } from '../ops/erasure/erasure.schemas.js';
import { finishRehearsal, makeInventory, rehearse } from '../ops/erasure/rehearsal.js';
import { listErasures, readErasure, readReceipt } from '../ops/erasure/view.js';
import { AppResponse } from '../types/app-response.js';
import { requireStepUpMfa } from '../middleware/mfa.middleware.js';
import { sessionUser } from '../auth/session-user.js';

export const erasureRouter = Router();

const idOf = (req: Request) => String(req.params.id);
/** The request as it stands after a step. */
const viewFor = (req: Request) => readErasure(idOf(req), sessionUser(req));

// Reading: whoever may approve. The case of a request is checked in the service.
erasureRouter.get('/', withAudit('READ', 'erasure'), requireAuth, requirePermission('erasure', 'approve'), asyncHandler(async (req, res) => {
  AppResponse.ok(res, 'Erasure requests', await listErasures(sessionUser(req)));
}));

erasureRouter.get('/:id', withAudit('READ', 'erasure'), requireAuth, requirePermission('erasure', 'approve'), asyncHandler(async (req, res) => {
  const view = await viewFor(req);
  noteAuditCase(req, view.caseId);
  AppResponse.ok(res, 'Erasure request', view);
}));

erasureRouter.get('/:id/receipt', withAudit('READ', 'erasure'), requireAuth, requirePermission('erasure', 'approve'), asyncHandler(async (req, res) => {
  AppResponse.ok(res, 'Receipt of a rehearsal', await readReceipt(idOf(req), sessionUser(req)));
}));

// 1. Request erasure
erasureRouter.post('/request', requireAuth, requireStepUpMfa, requirePermission('system', 'config'), asyncHandler(async (req, res) => {
  const { caseId, reason } = erasureRequestBody.parse(req.body);
  const result = await requestErasure(caseId, sessionUser(req).id, reason);
  return AppResponse.created(res, 'Erasure request created', result);
}));

// 2. Approve erasure, or end the request
erasureRouter.post('/:id/approve', withAudit('WRITE', 'erasure'), requireAuth, requireStepUpMfa, requirePermission('erasure', 'approve'), asyncHandler(async (req, res) => {
  const result = await approveErasure(idOf(req), sessionUser(req));
  return AppResponse.ok(res, 'Erasure approved', result);
}));

erasureRouter.post('/:id/refuse', withAudit('WRITE', 'erasure'), requireAuth, requireStepUpMfa, requirePermission('erasure', 'approve'), asyncHandler(async (req, res) => {
  await refuseErasure(idOf(req), sessionUser(req), closeBody.parse(req.body ?? {}).reason);
  AppResponse.ok(res, 'Erasure request refused', await viewFor(req));
}));

erasureRouter.post('/:id/withdraw', withAudit('WRITE', 'erasure'), requireAuth, requireStepUpMfa, requirePermission('system', 'config'), asyncHandler(async (req, res) => {
  await withdrawErasure(idOf(req), sessionUser(req).id, closeBody.parse(req.body ?? {}).reason);
  AppResponse.ok(res, 'Erasure request withdrawn', await viewFor(req));
}));

// 3. Rehearse it: an inventory of counts, then a run against simulated stores
erasureRouter.post('/:id/inventory', withAudit('WRITE', 'erasure'), requireAuth, requireStepUpMfa, requirePermission('system', 'config'), asyncHandler(async (req, res) => {
  await makeInventory(idOf(req), sessionUser(req).id, inventoryBody.parse(req.body ?? {}).expectedFence);
  AppResponse.ok(res, 'Inventory made', await viewFor(req));
}));

erasureRouter.post('/:id/rehearse', withAudit('WRITE', 'erasure'), requireAuth, requireStepUpMfa, requirePermission('system', 'config'), asyncHandler(async (req, res) => {
  const { expectedFence, outage } = rehearsalBody.parse(req.body ?? {});
  await rehearse(idOf(req), sessionUser(req).id, { expectedFence, outage });
  AppResponse.ok(res, 'Rehearsed. Nothing is deleted.', await viewFor(req));
}));

erasureRouter.post('/:id/finish', withAudit('WRITE', 'erasure'), requireAuth, requireStepUpMfa, requirePermission('system', 'config'), asyncHandler(async (req, res) => {
  const { expectedFence, checkedByHand } = finishBody.parse(req.body ?? {});
  await finishRehearsal(idOf(req), sessionUser(req).id, expectedFence, checkedByHand);
  AppResponse.ok(res, 'Rehearsal finished. Nothing is deleted.', await viewFor(req));
}));

// 4. Execute erasure: switched off, see the service. The answer is always a refusal.
erasureRouter.post('/:id/execute', requireAuth, requireStepUpMfa, requirePermission('system', 'config'), asyncHandler(async (req, _res) => {
  await executeErasure(idOf(req), sessionUser(req).id);
}));
