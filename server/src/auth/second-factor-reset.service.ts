/**
 * The only way back in for someone who has lost both the authenticator and the backup codes.
 * It removes the second factor and signs the account out; the owner then signs in as usual and has
 * to set up a new one. Used by an administrator (POST /api/users/:id/reset-second-factor) and, when
 * the only administrator is the one locked out, by the two officers of recovery-operator.ts at the
 * server (scripts/reset-second-factor.ts).
 */
import prisma from '../lib/db.js';
import { logAuditAction } from '../audit/audit.service.js';

export async function resetSecondFactor(
  userId: string,
  by: { administratorId: string } | { operatorId: string },
  reason: string,
): Promise<void> {
  // Written first: if it cannot be recorded, it does not happen.
  await logAuditAction({
    action: 'USER_UPDATE',
    actorType: 'USER',
    userId: 'administratorId' in by ? by.administratorId : by.operatorId,
    resourceType: 'user',
    resourceId: userId,
    metadata: { change: 'second factor reset', reason, ...by },
  });
  await prisma.$transaction([
    prisma.twoFactor.deleteMany({ where: { userId } }),
    prisma.passkey.deleteMany({ where: { userId } }),
    prisma.user.update({ where: { id: userId }, data: { twoFactorEnabled: false } }),
    prisma.session.deleteMany({ where: { userId } }),
    prisma.securityAlert.create({
      data: { userId, kind: 'SECOND_FACTOR_RESET', severity: 'HIGH', evidence: { reason, ...by } },
    }),
  ]);
}
