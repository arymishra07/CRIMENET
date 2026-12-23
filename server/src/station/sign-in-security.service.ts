/**
 * Sign-in security of one station, for its cyber security head. Only accounts of the own station, never the own one,
 * and never an administrator or a keeper of the audit log. Nothing here shows a case, and nothing changes a role.
 */
import { randomUUID } from 'node:crypto';
import { logAuditAction } from '../audit/audit.service.js';
import { AUTHENTICATOR_AGE, describeAuthenticator } from '../auth/authenticator-age.js';
import { demandFromAccount } from '../auth/demand-authenticator.service.js';
import { assertMayStill, assertNotOwnWork } from '../auth/own-work.js';
import type { SessionUser } from '../auth/session-user.js';
import type { Role } from '../generated/prisma/enums.js';
import prisma from '../lib/db.js';
import { AppError } from '../types/app-error.js';
import type { SignInAccount } from './station.schemas.js';

const NOT_OF_A_STATION: Role[] = ['ADMIN', 'AUDIT_LOGGER'];
/** Marks the account as closed by this block and by nothing else. A later suspension writes over it. */
const markOf = (blockId: string) => `Emergency block ${blockId}`;

export function stationOf({ policeStationId }: SessionUser): string {
  if (!policeStationId) throw AppError.forbidden(403, 'Your account has no station. An administrator has to set it.');
  return policeStationId;
}

export async function signInAccounts(user: SessionUser): Promise<SignInAccount[]> {
  const policeStationId = stationOf(user);
  const accounts = await prisma.user.findMany({
    where: { policeStationId, role: { notIn: NOT_OF_A_STATION } }, orderBy: { name: 'asc' },
    select: {
      id: true, name: true, role: true, banned: true, twoFactorEnabled: true, twoFactors: { select: AUTHENTICATOR_AGE, take: 1 },
      _count: { select: { sessions: { where: { expiresAt: { gt: new Date() } } } } },
    },
  });
  const blocks = await prisma.emergencyBlock.findMany({ where: { userId: { in: accounts.map(({ id }) => id) }, liftedAt: null } });
  const blockers = await prisma.user.findMany({ where: { id: { in: blocks.map((one) => one.blockedById) } }, select: { id: true, name: true } });
  return accounts.map((account) => {
    const block = blocks.find((one) => one.userId === account.id);
    return {
      id: account.id, name: account.name, role: account.role!, suspended: account.banned ?? false,
      twoStepOn: account.twoFactorEnabled ?? false,
      authenticator: account.twoFactorEnabled && account.twoFactors[0] ? describeAuthenticator(account.twoFactors[0]) : null,
      openSessions: account._count.sessions,
      block: block ? {
        reason: block.reason, blockedAt: block.blockedAt.toISOString(), blockedBy: blockers.find(({ id }) => id === block.blockedById)?.name ?? 'Unknown',
      } : null,
      isYou: account.id === user.id,
    };
  });
}

/** The same answer for an unknown account and for one that is not theirs to look after. */
async function accountAt(user: SessionUser, id: string, ownAccountMessage: string): Promise<{ id: string; policeStationId: string }> {
  if (id === user.id) throw AppError.badRequest(400, ownAccountMessage);
  const policeStationId = stationOf(user);
  const account = await prisma.user.findFirst({ where: { id, policeStationId, role: { notIn: NOT_OF_A_STATION } }, select: { id: true } });
  if (!account) throw AppError.notFound(404, 'No such account at your station.');
  return { id: account.id, policeStationId };
}

const note = (actorId: string, action: 'USER_BAN' | 'USER_UPDATE', userId: string, metadata: Record<string, unknown>) =>
  logAuditAction({ userId: actorId, action, resourceType: 'user', resourceId: userId, metadata });

export async function demandNew(user: SessionUser, id: string, { reason, signOutNow }: { reason: string; signOutNow: boolean }): Promise<void> {
  const account = await accountAt(user, id, 'Change your own authenticator under Two-step verification.');
  if ((await demandFromAccount(account.id, { administratorId: user.id, reason, signOutNow })) === 0) {
    throw AppError.conflict(409, 'This account has no authenticator yet. It sets one up at its next sign-in.');
  }
}

export async function endSessions(user: SessionUser, id: string): Promise<number> {
  const account = await accountAt(user, id, 'Use Sign out to end your own session.');
  await note(user.id, 'USER_UPDATE', account.id, { change: 'sessions ended' });
  return (await prisma.session.deleteMany({ where: { userId: account.id } })).count;
}

/** Closes the account at once. It stands until the station head or an administrator lifts it. */
export async function blockAccount(user: SessionUser, id: string, reason: string): Promise<void> {
  const account = await accountAt(user, id, 'You cannot block your own account.');
  const blockId = randomUUID();
  await prisma.$transaction(async (tx) => {
    await assertMayStill(tx, user.id, 'signInSecurity', 'block');
    const { count } = await tx.user.updateMany({
      where: { id: account.id, policeStationId: account.policeStationId, banned: { not: true } }, data: { banned: true, banReason: markOf(blockId), banExpires: null },
    });
    if (count !== 1) throw AppError.conflict(409, 'This account is blocked or suspended already.');
    await tx.emergencyBlock.create({ data: { id: blockId, userId: account.id, policeStationId: account.policeStationId, reason, blockedById: user.id } });
    await tx.session.deleteMany({ where: { userId: account.id } });
  });
  await note(user.id, 'USER_BAN', account.id, { change: 'blocked in an emergency', blockId });
}

/** By the station head. Not by the one who blocked it, and not over a suspension by an administrator. */
export async function liftBlock(user: SessionUser, id: string, reason: string): Promise<void> {
  const account = await accountAt(user, id, 'An administrator has to lift the block of your own account.');
  const block = await prisma.emergencyBlock.findFirst({ where: { userId: account.id, liftedAt: null } });
  if (!block) throw AppError.conflict(409, 'No emergency block stands on this account.');
  assertNotOwnWork(user.id, [block.blockedById], 'You blocked this account, so somebody else has to lift the block.');
  // First, so that the account is never open again without it.
  await demandFromAccount(account.id, { administratorId: user.id, reason: 'emergency block lifted' });
  await prisma.$transaction(async (tx) => {
    await assertMayStill(tx, user.id, 'signInSecurity', 'liftBlock');
    const lifted = await tx.emergencyBlock.updateMany({ where: { id: block.id, liftedAt: null }, data: { liftedAt: new Date(), liftedById: user.id, liftedReason: reason } });
    const opened = await tx.user.updateMany({ where: { id: account.id, banned: true, banReason: markOf(block.id) }, data: { banned: false, banReason: null, banExpires: null } });
    if (lifted.count !== 1 || opened.count !== 1) throw AppError.conflict(409, 'This account was suspended by an administrator, or somebody changed it just now. An administrator has to open it.');
  });
  await note(user.id, 'USER_UPDATE', account.id, { change: 'emergency block lifted', blockId: block.id });
}
