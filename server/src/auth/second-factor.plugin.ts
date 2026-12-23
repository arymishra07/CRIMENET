/**
 * Makes the library's two-factor endpoints fit accounts that sign in with Google or OIDC.
 *
 * The library asks for a code only after a password sign-in, and lets any session that has not
 * given one read, renew or remove the second factor. Here every sign-in endpoint is closed to a
 * session that still owes a code, except those it needs to give one; wrong codes are counted; and
 * the session keeps the time of its last right code (`twoFactorVerifiedAt`), which requireAuth and
 * requireStepUpMfa read.
 */
import { APIError, createAuthEndpoint, createAuthMiddleware, getSessionFromCtx, isAPIError } from 'better-auth/api';
import type { BetterAuthPlugin } from 'better-auth';
import qrcode from 'qrcode';
import prisma from '../lib/db.js';
import { audit, logAuditAction } from '../audit/audit.service.js';
import { env } from '../env.js';
import { earlierForStation, mustReplace } from './authenticator-age.js';
import { AUTHENTICATOR, replaceAuthenticatorEndpoints, REPLACE_CONFIRM, REPLACE_START } from './replace-authenticator.js';
import {
  FRESH_CODE_NEEDED, gaveSecondFactor, gaveSecondFactorRecently, needsSecondFactor, NEW_AUTHENTICATOR_NEEDED, sessionEnd, signInStillNeeds,
} from './session-rules.js';
import { isSignInRefusal, recordFailedSignIn } from './sign-in-refusal.js';
import { countTry } from './wrong-codes.js';

const VERIFY = ['/two-factor/verify-totp', '/two-factor/verify-backup-code'];
/** Signing in and out, and reading who is signed in. Everything else needs a session. browserCheck() guards the ways in. */
const OPEN = /^\/(sign-in\/social|callback\/.+|dev\/.+|browser-check|get-session|sign-out|sign-in-methods|second-factor\/status|error|ok)$/;
/**
 * Not used by any screen. A passkey would sign in without Google and without a code; an emailed
 * code is not set up; the set-up link shows the secret again; accounts are managed under /api/users.
 */
const CLOSED = /^\/(passkey\/.+|admin\/.+|two-factor\/(get-totp-uri|send-otp|verify-otp))$/;
const NEEDS_FRESH_CODE = ['/two-factor/disable', '/two-factor/generate-backup-codes', REPLACE_START];
/** All that is left to a session that has to replace its authenticator first. */
const REPLACING = [AUTHENTICATOR, REPLACE_START, REPLACE_CONFIRM];

const SIGN_IN = /^\/(callback\/.+|sign-in\/.+|dev\/sign-in)$/;
/** Anyone can cause these by opening the return address by hand; nobody has tried to sign in yet. */
const NO_ONE_YET = /^(state_.+|please_restart_the_process|invalid_callback_request|internal_server_error)$/;

const refuse = ({ error, message }: { error: string; message: string }, status: 'UNAUTHORIZED' | 'FORBIDDEN' = 'FORBIDDEN') =>
  new APIError(status, { code: error, message });

/** The reason a sign-in endpoint answered with an error or sent the browser to its error page. */
function failure(returned: unknown): string | null {
  if (!isAPIError(returned)) return null;
  const location = new Headers(returned.headers).get('location');
  const reason = location ? new URL(location, 'http://localhost').searchParams.get('error') : (returned.body?.code ?? 'refused');
  return reason ? reason.slice(0, 60) : null;
}

export const secondFactor = () =>
  ({
    id: 'second-factor',
    endpoints: {
      secondFactorStatus: createAuthEndpoint('/second-factor/status', { method: 'GET' }, async (ctx) => {
        const current = await getSessionFromCtx(ctx);
        if (!current) throw new APIError('UNAUTHORIZED', { message: 'Unauthorized' });
        return ctx.json({
          required: needsSecondFactor(current.user),
          enrolled: current.user['twoFactorEnabled'] === true,
          verified: gaveSecondFactor(asTimes(current.session), current.user),
          fresh: gaveSecondFactorRecently(asTimes(current.session), current.user),
        });
      }),
      ...replaceAuthenticatorEndpoints,
    },
    // The library's limit for its own code endpoints.
    rateLimit: [{ pathMatcher: (path: string) => path.startsWith('/second-factor/replace/'), window: 10, max: 3 }],
    hooks: {
      before: [
        {
          matcher: (ctx) => !OPEN.test(ctx.path ?? ''),
          handler: createAuthMiddleware(async (ctx) => {
            if (CLOSED.test(ctx.path)) throw new APIError('FORBIDDEN', { message: 'This way of signing in is not in use.' });
            const current = await getSessionFromCtx(ctx);
            if (!current) throw new APIError('UNAUTHORIZED', { message: 'Unauthorized' });
            const { user } = current;
            const session = asTimes(current.session);
            const end = sessionEnd(session, user);
            if (end) throw refuse(end, 'UNAUTHORIZED');

            if (VERIFY.includes(ctx.path)) {
              await countTry(ctx.context.adapter, user.id);
              return;
            }
            if (ctx.path === '/two-factor/enable' || !needsSecondFactor(user)) return;
            const missing = signInStillNeeds(session, user);
            if (missing && !(missing === NEW_AUTHENTICATOR_NEEDED && REPLACING.includes(ctx.path))) throw refuse(missing);
            if (NEEDS_FRESH_CODE.includes(ctx.path) && !gaveSecondFactorRecently(session, user)) throw refuse(FRESH_CODE_NEEDED);
            // Removing it would be a way out where the second factor is a free choice.
            if (ctx.path === '/two-factor/disable' && (await mustReplace(user.id))) throw refuse(NEW_AUTHENTICATOR_NEEDED);
          }),
        },
      ],
      after: [
        {
          matcher: (ctx) => ctx.path === '/two-factor/enable',
          handler: createAuthMiddleware(async (ctx) => {
            const made = ctx.context.returned as { totpURI?: string } | undefined;
            // Drawn here, so that the secret goes to no other library or service.
            if (made?.totpURI) return ctx.json({ ...made, qr: await qrcode.toDataURL(made.totpURI) });
          }),
        },
        {
          matcher: (ctx) => VERIFY.includes(ctx.path ?? ''),
          handler: createAuthMiddleware(async (ctx) => {
            // Setting up replaces the session, and the new one is what counts from here on.
            const current = ctx.context.newSession ?? (await getSessionFromCtx(ctx));
            if (!current) return;
            const userId = current.user.id;
            const entry = { actorType: 'USER', userId, resourceType: 'user', resourceId: userId } as const;
            const metadata = { method: ctx.path.endsWith('backup-code') ? 'backup code' : 'authenticator app' };
            if (isAPIError(ctx.context.returned)) {
              await audit.record({ ...entry, action: 'MFA_FAILED', outcome: 'DENIED', metadata });
              return;
            }
            // A backup code from an unfinished set-up proves nothing.
            if (current.user['twoFactorEnabled'] !== true) return;
            const now = new Date();
            // The library makes a new session when an authenticator is confirmed for the first time, and only then.
            const setUp = Boolean(ctx.context.newSession);
            if (setUp) {
              const station = current.user['policeStationId'];
              const dueEarlierByDays = earlierForStation(typeof station === 'string' ? station : null, env.SECOND_FACTOR_MAX_DAYS);
              await prisma.twoFactor.updateMany({ where: { userId }, data: { setUpAt: now, dueEarlierByDays } });
            }
            // Asked once, with the first code of a sign-in: work that has begun is not cut off.
            const because = gaveSecondFactor(asTimes(current.session), current.user) ? null : await mustReplace(userId);
            await ctx.context.internalAdapter.updateSession(current.session.token, {
              twoFactorVerifiedAt: now, updatedAt: now, ...(because ? { mustReplaceAuthenticator: true } : {}),
            });
            await ctx.context.adapter.update({
              model: 'twoFactor',
              where: [{ field: 'userId', value: userId }],
              update: { failedVerificationCount: 0, lockedUntil: null },
            });
            await audit.record({
              ...entry, action: 'MFA_VERIFY', outcome: 'SUCCESS',
              metadata: {
                ...metadata,
                ...(setUp ? { change: 'authenticator set up' } : {}),
                ...(because ? { change: 'authenticator has to be replaced', because } : {}),
              },
            });
          }),
        },
        {
          matcher: (ctx) => ctx.path === '/two-factor/disable',
          handler: createAuthMiddleware(async (ctx) => {
            const current = ctx.context.newSession;
            if (isAPIError(ctx.context.returned) || !current) return;
            const userId = current.user.id;
            await ctx.context.internalAdapter.updateSession(current.session.token, { twoFactorVerifiedAt: null });
            // They were let in by the authenticator that has just been removed.
            await ctx.context.adapter.deleteMany({
              model: 'session',
              where: [{ field: 'userId', value: userId }, { field: 'id', operator: 'ne', value: current.session.id }],
            });
            await logAuditAction({
              userId, action: 'USER_UPDATE', resourceType: 'user', resourceId: userId,
              metadata: { change: 'second factor removed by its owner' },
            });
          }),
        },
        {
          matcher: (ctx) => SIGN_IN.test(ctx.path ?? ''),
          handler: createAuthMiddleware(async (ctx) => {
            const reason = failure(ctx.context.returned);
            // Our own refusals are written down where they are made, with the account.
            if (reason && !isSignInRefusal(reason) && !NO_ONE_YET.test(reason)) await recordFailedSignIn(reason);
          }),
        },
      ],
    },
  }) satisfies BetterAuthPlugin;

/** The library types a session without the fields added in lib/auth.ts. */
function asTimes(session: { createdAt: Date; updatedAt: Date } & Record<string, unknown>) {
  const at = session['twoFactorVerifiedAt'];
  return {
    ...session,
    twoFactorVerifiedAt: at instanceof Date || typeof at === 'string' ? at : null,
    mustReplaceAuthenticator: session['mustReplaceAuthenticator'] === true,
  };
}
