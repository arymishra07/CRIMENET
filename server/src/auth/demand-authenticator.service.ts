/**
 * Asks for a new authenticator: by an administrator, or by an event such as a transfer. It takes
 * effect with the next sign-in, or at once when the accounts are signed out as well. The present
 * authenticator stays in force until its owner replaces it; nothing here removes it (that is
 * second-factor-reset.service.ts), and nothing takes a demand back.
 */
import prisma from '../lib/db.js';
import { logAuditAction } from '../audit/audit.service.js';
import type { Prisma } from '../generated/prisma/client.js';

export interface Demand {
  /** Without one it was an event from another system. */
  administratorId?: string;
  reason: string;
  signOutNow?: boolean;
}

/** Accounts without an authenticator are passed over: they set up a new one in any case. Returns how many were asked. */
async function demand(who: Prisma.UserWhereInput, about: { resourceType: string; resourceId: string }, by: Demand): Promise<number> {
  const accounts = await prisma.user.findMany({ where: { ...who, twoFactorEnabled: true }, select: { id: true } });
  if (accounts.length === 0) return 0;
  const accountIds = accounts.map((account) => account.id);
  const signedOut = by.signOutNow ?? false;
  // Written first: if it cannot be recorded, it does not happen.
  await logAuditAction({
    ...about,
    action: 'USER_UPDATE',
    actorType: by.administratorId ? 'USER' : 'SYSTEM',
    userId: by.administratorId,
    metadata: { change: 'new authenticator demanded', reason: by.reason, signedOut, accountIds },
  });
  const userId = { in: accountIds };
  await prisma.$transaction([
    // A change that is under way is closed: its picture was shown before the demand.
    prisma.twoFactor.updateMany({
      where: { userId }, data: { replaceDemandedAt: new Date(), pendingId: null, pendingSecret: null, pendingAt: null },
    }),
    ...(signedOut ? [prisma.session.deleteMany({ where: { userId } })] : []),
  ]);
  return accountIds.length;
}

export const demandFromAccount = (userId: string, by: Demand) =>
  demand({ id: userId }, { resourceType: 'user', resourceId: userId }, by);

/** Every active account of the station but the administrator's own. */
export const demandFromStation = (policeStationId: string, by: Demand & { administratorId: string }) =>
  demand({ policeStationId, banned: false, id: { not: by.administratorId } }, { resourceType: 'police-station', resourceId: policeStationId }, by);
