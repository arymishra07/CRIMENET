/**
 * The posts of one station, filled by its station head. An administrator still fills every post; the head fills the
 * ones below, for the own station only, and never the own one.
 */
import { logAuditAction } from '../audit/audit.service.js';
import { changeRole, takeAccessAway } from '../auth/change-access.js';
import type { Role } from '../auth/policy/index.js';
import type { SessionUser } from '../auth/session-user.js';
import prisma from '../lib/db.js';
import { createInvitedUser } from '../repositories/invited-user.repository.js';
import { AppError } from '../types/app-error.js';
import { stationOf } from './sign-in-security.service.js';
import type { Appointments } from './station.schemas.js';

/** Not the own post, not one outside the station, and nobody who watches over the station head. */
export const APPOINTED_BY_HEAD: readonly Role[] = ['SUPERVISOR', 'INSPECTOR', 'ANALYST', 'FORENSIC_EXPERT', 'UPLOADER', 'CYBER_SECURITY_HEAD'];
const roleOf = (role: string | null | undefined): Role | undefined => APPOINTED_BY_HEAD.find((one) => one === role);

function wanted(role: string): Role {
  const found = roleOf(role);
  if (!found) throw AppError.forbidden(403, 'A station head cannot appoint to this designation. An administrator does.');
  return found;
}

export async function appointmentsOf(head: SessionUser): Promise<Appointments> {
  const invites = await prisma.invitedUser.findMany({ where: { policeStationId: stationOf(head) }, orderBy: { createdAt: 'desc' } });
  const accounts = await prisma.user.findMany({ where: { email: { in: invites.map(({ email }) => email) } }, select: { id: true, email: true, name: true } });
  return {
    roles: [...APPOINTED_BY_HEAD],
    posts: invites.map((invite) => {
      const account = accounts.find(({ email }) => email === invite.email);
      return {
        id: invite.id, email: invite.email, name: account?.name ?? null, role: invite.role, status: invite.status, invitedAt: invite.createdAt.toISOString(),
        mayChange: Boolean(roleOf(invite.role)) && account?.id !== head.id && invite.status !== 'REVOKED',
      };
    }),
  };
}

export async function appoint(head: SessionUser, given: { email: string; role: string }, ipAddress?: string): Promise<{ id: string }> {
  const role = wanted(given.role);
  const email = given.email.toLowerCase().trim();
  const invite = await createInvitedUser({ email, role, policeStationId: stationOf(head), invitedById: head.id });
  await logAuditAction({ userId: head.id, action: 'INVITE_CREATE', resourceType: 'user', resourceId: invite.id, metadata: { email, role }, ipAddress });
  return { id: invite.id };
}

/** The same answer for an unknown invitation and for one of another station. */
async function postOf(head: SessionUser, inviteId: string) {
  const invite = await prisma.invitedUser.findFirst({ where: { id: inviteId, policeStationId: stationOf(head) } });
  if (!invite) throw AppError.notFound(404, 'No such appointment at your station.');
  const account = await prisma.user.findUnique({ where: { email: invite.email }, select: { id: true, role: true } });
  if (account?.id === head.id) throw AppError.badRequest(400, 'You cannot change your own post.');
  if (!roleOf(invite.role) || (account?.role && !roleOf(account.role))) throw AppError.forbidden(403, 'This post is filled by an administrator.');
  return { invite, accountId: account?.id };
}

export async function moveTo(head: SessionUser, inviteId: string, given: string, ipAddress?: string): Promise<void> {
  const role = wanted(given);
  const { invite, accountId } = await postOf(head, inviteId);
  await changeRole(invite, accountId, role, { userId: head.id, ipAddress });
}

export async function endPost(head: SessionUser, inviteId: string, ipAddress?: string): Promise<void> {
  const { invite, accountId } = await postOf(head, inviteId);
  await takeAccessAway(invite, accountId, { userId: head.id, ipAddress });
}
