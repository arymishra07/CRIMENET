/** One station: who can sign in, its log, and its posts. Each answer is limited to the station of the caller. */
import { Router } from 'express';
import type { Request, RequestHandler } from 'express';
import { requirePermission } from '../auth/rbac.middleware.js';
import { sessionUser } from '../auth/session-user.js';
import { withAudit } from '../middleware/audit.middleware.js';
import { requireStepUpMfa } from '../middleware/mfa.middleware.js';
import { requireAuth } from '../middleware/require-auth.middleware.js';
import { appoint, appointmentsOf, endPost, moveTo } from '../station/appointments.service.js';
import { blockAccount, demandNew, endSessions, liftBlock, signInAccounts } from '../station/sign-in-security.service.js';
import { stationLog } from '../station/station-log.service.js';
import { appointmentBody, appointmentRoleBody, demandBody, reasonBody, stationLogQuery } from '../station/station.schemas.js';
import { AppResponse } from '../types/app-response.js';
import { asyncHandler } from '../utils/async-handler.js';

export const stationRouter = Router();
stationRouter.use(requireAuth);

const idOf = (req: Request) => req.params.id as string;
const manage: RequestHandler[] = [requireStepUpMfa, requirePermission('signInSecurity', 'manage')];

stationRouter.get('/sign-in', withAudit('READ', 'user'), requirePermission('signInSecurity', 'read'), asyncHandler(async (req, res) => {
  AppResponse.ok(res, 'Accounts of your station', await signInAccounts(sessionUser(req)));
}));

stationRouter.get('/log', withAudit('READ', 'audit-log'), requirePermission('stationLog', 'read'), asyncHandler(async (req, res) => {
  AppResponse.ok(res, 'Log of your station', await stationLog(sessionUser(req), stationLogQuery.parse(req.query).before));
}));

// The changes write their own audit entry, naming what was done.
stationRouter.post('/sign-in/:id/demand-authenticator', withAudit('USER_UPDATE', 'user'), ...manage, asyncHandler(async (req, res) => {
  const body = demandBody.parse(req.body ?? {});
  await demandNew(sessionUser(req), idOf(req), body);
  AppResponse.ok(res, body.signOutNow ? 'Signed out. The authenticator is changed at the next sign-in.' : 'The authenticator is changed at the next sign-in.', null);
}));

stationRouter.post('/sign-in/:id/end-sessions', withAudit('USER_UPDATE', 'user'), ...manage, asyncHandler(async (req, res) => {
  AppResponse.ok(res, 'Signed out everywhere.', { ended: await endSessions(sessionUser(req), idOf(req)) });
}));

stationRouter.post('/sign-in/:id/block', withAudit('USER_BAN', 'user'), requireStepUpMfa, requirePermission('signInSecurity', 'block'), asyncHandler(async (req, res) => {
  await blockAccount(sessionUser(req), idOf(req), reasonBody.parse(req.body ?? {}).reason);
  AppResponse.ok(res, 'Blocked and signed out. The station head or an administrator can lift it.', null);
}));

stationRouter.post('/sign-in/:id/lift-block', withAudit('USER_UPDATE', 'user'), requireStepUpMfa, requirePermission('signInSecurity', 'liftBlock'), asyncHandler(async (req, res) => {
  await liftBlock(sessionUser(req), idOf(req), reasonBody.parse(req.body ?? {}).reason);
  AppResponse.ok(res, 'The block is lifted. The authenticator is changed at the next sign-in.', null);
}));

stationRouter.get('/appointments', withAudit('READ', 'invited-user'), requirePermission('appointment', 'read'), asyncHandler(async (req, res) => {
  AppResponse.ok(res, 'Posts of your station', await appointmentsOf(sessionUser(req)));
}));

stationRouter.post('/appointments', withAudit('INVITE_CREATE', 'invited-user'), requireStepUpMfa, requirePermission('appointment', 'write'), asyncHandler(async (req, res) => {
  AppResponse.created(res, 'Invited. The account opens at the first sign-in.', await appoint(sessionUser(req), appointmentBody.parse(req.body ?? {}), req.ip));
}));

stationRouter.patch('/appointments/:id/role', withAudit('USER_UPDATE', 'invited-user'), requireStepUpMfa, requirePermission('appointment', 'write'), asyncHandler(async (req, res) => {
  await moveTo(sessionUser(req), idOf(req), appointmentRoleBody.parse(req.body ?? {}).role, req.ip);
  AppResponse.ok(res, 'Changed. The account has to sign in again.', null);
}));

stationRouter.post('/appointments/:id/revoke', withAudit('INVITE_REVOKE', 'invited-user'), requireStepUpMfa, requirePermission('appointment', 'write'), asyncHandler(async (req, res) => {
  await endPost(sessionUser(req), idOf(req), req.ip);
  AppResponse.ok(res, 'The access is taken away and the account signed out.', null);
}));
