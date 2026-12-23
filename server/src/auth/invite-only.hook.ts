/**
 * Invite-only sign-in gate — Better Auth databaseHooks.user.create.before
 *
 * Called by Better Auth on every first-time Google sign-in (i.e., when it
 * would create a new `user` row). We check whether the incoming email has a
 * matching InvitedUser row with status PENDING.
 *
 *  ✅ Match + PENDING  → let the user be created; copy role / policeStationId
 *                        onto the new user; flip InvitedUser to ACTIVE.
 *  ❌ No match         → throw → Better Auth rejects the sign-in; no user
 *                        row is ever written.
 *
 * This ensures Google OAuth proves only *identity* (who you are); the
 * *authorization* decision (are you allowed in at all, and with which role)
 * lives entirely in InvitedUser — a table only an ADMIN can write to.
 */

import type { BetterAuthPlugin, GenericEndpointContext } from 'better-auth';
import prisma from '../lib/db.js';
import { isSampleAccount } from './dev-accounts.js';
import { refuseSignIn } from './sign-in-refusal.js';

// The shape Better Auth passes to the before-create hook.
// `& Record<string, unknown>` is what the Better Auth type requires.
type UserBeforeCreateInput = {
  id: string;
  email: string;
  name: string;
  image?: string | null | undefined;
  createdAt: Date;
  updatedAt: Date;
  emailVerified: boolean;
} & Record<string, unknown>;

/**
 * databaseHooks.user.create.before handler.
 *
 * Return value semantics (Better Auth 1.x):
 *   - Return `{ data: { ...user, role, policeStationId } }` → creation
 *     proceeds with the mutated data.
 *   - Throw an APIError → creation is aborted and the browser goes back to
 *     the sign-in page with the reason.
 */
export async function inviteOnlyCreateBefore(
  user: UserBeforeCreateInput,
  _context: GenericEndpointContext | null,
): Promise<{ data: UserBeforeCreateInput }> {
  const { email } = user;

  const normalizedEmail = email.toLowerCase().trim();

  const { env } = await import('../env.js');
  if (env.ALLOWED_EMAIL_DOMAINS) {
    const domain = normalizedEmail.split('@')[1] || '';
    const allowed = env.ALLOWED_EMAIL_DOMAINS.split(',').map((d: string) => d.trim().toLowerCase());
    if (!allowed.includes(domain)) {
      await refuseSignIn('email_domain', { email: normalizedEmail });
    }
  }

  // Look up an invite for this email (just to get role/station data).
  const invite = await prisma.invitedUser.findUnique({
    where: { email: normalizedEmail },
    select: { id: true, status: true, role: true, policeStationId: true, expiresAt: true },
  });

  if (!invite || invite.status !== 'PENDING' || invite.expiresAt < new Date()) {
    return refuseSignIn(
      !invite ? 'not_invited' : ({ ACTIVE: 'invite_used', PENDING: 'invite_expired', REVOKED: 'access_removed' } as const)[invite.status],
      { email: normalizedEmail },
    );
  }

  // Atomic consumption: ensures no double-use race.
  const { count } = await prisma.invitedUser.updateMany({
    where: { id: invite.id, status: 'PENDING', expiresAt: { gt: new Date() } },
    data: { status: 'ACTIVE', activatedAt: new Date() },
  });

  if (count !== 1) {
    return refuseSignIn('invite_used', { email: normalizedEmail });
  }

  // Set mid-creation flag for the session hook in the same context
  if (_context) {
    (_context as any).__isMidCreation = true;
  }

  // Return the mutated user data — Better Auth's hook contract requires
  // wrapping it in `{ data: ... }` (see init-options type definition).
  // role and policeStationId land on the user row via additionalFields.
  return {
    data: {
      ...user,
      email: normalizedEmail,
      role: invite.role,
      policeStationId: invite.policeStationId || undefined,
    },
  };
}

/**
 * The admin plugin refuses a suspended account before the hook below runs, without saying whose it
 * was. Listed before it, this one refuses first and writes the account down.
 */
export const refuseSuspended = () =>
  ({
    id: 'refuse-suspended',
    init: () => ({
      options: {
        databaseHooks: {
          session: {
            create: {
              before: async ({ userId }: { userId: string }) => {
                const user = await prisma.user.findUnique({ where: { id: userId }, select: { banned: true } });
                if (user?.banned) await refuseSignIn('account_suspended', { userId });
              },
            },
          },
        },
      },
    }),
  }) satisfies BetterAuthPlugin;

export async function syncUserOnSessionCreate(
  session: any,
  _context: GenericEndpointContext | null,
): Promise<{ data: any }> {
  // We need to look up the user by session.userId
  const user = await prisma.user.findUnique({
    where: { id: session.userId },
    select: { id: true, email: true, banned: true },
  });

  if (!user) {
    if (_context && (_context as any).__isMidCreation) {
      return { data: session };
    }
    return refuseSignIn('not_invited', {});
  }
  if (user.banned) return refuseSignIn('account_suspended', { userId: user.id });
  const { env } = await import('../env.js');
  if (!env.AUTH_DEV_LOGIN && isSampleAccount(user.email)) return refuseSignIn('sample_account_off', { userId: user.id });

  // Verify authoritative invite
  const invite = await prisma.invitedUser.findUnique({
    where: { email: user.email },
    select: { status: true, role: true, policeStationId: true },
  });

  if (!invite || invite.status === 'REVOKED') {
    return refuseSignIn('access_removed', { userId: user.id });
  }

  // Synchronize role and policeStationId if they drifted
  await prisma.user.update({
    where: { id: user.id },
    data: { role: invite.role, policeStationId: invite.policeStationId },
  });

  // Enforce max 2 concurrent sessions
  const activeSessions = await prisma.session.findMany({
    where: { userId: user.id },
    orderBy: { createdAt: 'desc' },
  });
  if (activeSessions.length >= 2) {
    const toRevoke = activeSessions.slice(1); // keep the most recent 1, plus this new 1 = 2
    // Another sign-in at the same moment may have ended them already.
    await prisma.session.deleteMany({ where: { id: { in: toRevoke.map(({ id }) => id) } } });
  }

  return { data: session };
}
