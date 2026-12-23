/** Invites the first administrator, so that a new installation has someone who can invite the rest. */
import type { PrismaClient } from '../generated/prisma/client.js';

const YEAR_MS = 365 * 24 * 60 * 60 * 1000;

export async function inviteFirstAdmin(db: PrismaClient, email: string | undefined): Promise<'not_set' | 'exists' | 'invited'> {
  const address = email?.toLowerCase().trim();
  if (!address) return 'not_set';
  if (await db.invitedUser.findUnique({ where: { email: address } })) return 'exists';

  // An invitation needs an inviter. This account has no way to sign in.
  const system =
    (await db.user.findUnique({ where: { email: 'system@crimenet.local' } })) ??
    (await db.user.create({ data: { name: 'System Bootstrap', email: 'system@crimenet.local', role: 'ADMIN' } }));

  await db.invitedUser.create({
    data: { email: address, role: 'ADMIN', status: 'PENDING', expiresAt: new Date(Date.now() + YEAR_MS), invitedById: system.id },
  });
  return 'invited';
}
