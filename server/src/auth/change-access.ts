/**
 * Changes the role behind an invitation, or takes the access away. The account takes its role from the invitation at
 * sign-in only, so both are changed and the account signs in again. Who may do it is decided before: an administrator
 * for every role, a station head for the posts of the station.
 */
import { logAuditAction } from '../audit/audit.service.js';
import type { InvitedUser } from '../generated/prisma/client.js';
import prisma from '../lib/db.js';
import { demandFromAccount } from './demand-authenticator.service.js';
import type { Role } from './policy/index.js';

interface By {
  userId: string;
  ipAddress?: string;
}
type Invite = Pick<InvitedUser, 'id' | 'role' | 'email'>;

export async function changeRole(invite: Invite, accountId: string | undefined, role: Role, by: By): Promise<InvitedUser> {
  // Before the change: if it fails halfway, the account is asked for more and not for less.
  if (accountId && role !== invite.role) await demandFromAccount(accountId, { administratorId: by.userId, reason: 'role changed' });

  const [updated] = await prisma.$transaction([
    prisma.invitedUser.update({ where: { id: invite.id }, data: { role } }),
    ...(accountId
      ? [
          prisma.user.update({ where: { id: accountId }, data: { role } }),
          prisma.session.deleteMany({ where: { userId: accountId } }),
        ]
      : []),
  ]);

  await logAuditAction({
    ...by,
    action: 'USER_UPDATE',
    resourceType: 'user',
    resourceId: accountId ?? invite.id,
    before: { role: invite.role },
    after: { role },
    metadata: { change: 'role', inviteId: invite.id },
  });
  return updated;
}

export async function takeAccessAway(invite: Invite, accountId: string | undefined, by: By): Promise<void> {
  // The invitation is checked only at sign-in, so whoever is signed in now is signed out.
  const [updated] = await prisma.$transaction([
    prisma.invitedUser.update({ where: { id: invite.id }, data: { status: 'REVOKED' } }),
    ...(accountId ? [prisma.session.deleteMany({ where: { userId: accountId } })] : []),
  ]);
  await logAuditAction({ ...by, action: 'INVITE_REVOKE', resourceType: 'user', resourceId: invite.id, metadata: { email: updated.email } });
}
