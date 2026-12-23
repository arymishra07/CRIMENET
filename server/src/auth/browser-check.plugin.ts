/**
 * Every way in needs a task that this browser has solved (browser-task.ts), once for each try. It
 * stands before the other plugins, so a request without one is not counted against an account.
 *
 * Tries are counted by address. A browser that has given a right code before has a count of its own:
 * someone who uses up the tries of a police station's network does not keep its officers out.
 * Wrong codes are counted by account in wrong-codes.ts.
 */
import { APIError, createAuthEndpoint, createAuthMiddleware, getIP, getSessionFromCtx, isAPIError } from 'better-auth/api';
import type { BetterAuthPlugin } from 'better-auth';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { BASE_BITS, MOST_EXTRA_BITS, newTask, PARTS, PURPOSES, readSolved, type Purpose } from './browser-task.js';
import { REPLACE_CONFIRM } from './replace-authenticator.js';
import { countTryOf, haveToWait, removeOldRows, triesOf, useOnce } from './sign-in-counts.js';
import { recordFailedSignIn } from './sign-in-refusal.js';
import { wrongCodesOf } from './wrong-codes.js';

type Context = Parameters<Parameters<typeof createAuthMiddleware>[0]>[0];

export const CHECK_HEADER = 'x-browser-check';
/** The ways in. The limits in lib/auth.ts leave these to the counts here. */
export const CHECKED = ['/sign-in/social', '/dev/sign-in', '/two-factor/verify-totp', '/two-factor/verify-backup-code', REPLACE_CONFIRM];
/** A whole station can sit behind one address. */
const MOST_FROM_ADDRESS = 300;
const MOST_FROM_KNOWN_BROWSER = 60;
const KNOWN_FOR_SECONDS = 90 * 86_400;

/** Any sign-in address counts, also one that a later version of the library may add. */
export function purposeOf(path: string): Purpose | null {
  if (path === '/dev/sign-in') return 'sample-sign-in';
  if (path === '/two-factor/verify-backup-code') return 'backup-code';
  if (path === '/two-factor/verify-totp' || path === REPLACE_CONFIRM) return 'code';
  return path.startsWith('/sign-in/') ? 'sign-in' : null;
}
const isCode = (purpose: Purpose) => purpose === 'code' || purpose === 'backup-code';

const knownCookie = (ctx: Context) => ctx.context.createAuthCookie('known_browser', { maxAge: KNOWN_FOR_SECONDS });
const knownBrowser = async (ctx: Context) => (await ctx.getSignedCookie(knownCookie(ctx).name, ctx.context.secret)) || null;

async function whoTries(ctx: Context, purpose: Purpose) {
  const known = await knownBrowser(ctx);
  if (known) return { who: `${purpose}/browser/${known}`, most: MOST_FROM_KNOWN_BROWSER, where: 'from this browser' };
  const from = ctx.request ?? ctx.headers;
  return { who: `${purpose}/address/${(from && getIP(from, ctx.context.options)) ?? 'unknown'}`, most: MOST_FROM_ADDRESS, where: 'from this network' };
}

/** Harder from a quarter of the limit and from half of it, and after every third wrong code. */
function bitsNeeded(count: number, most: number, wrongCodes: number): number {
  const byCount = count >= most / 2 ? 2 : count >= most / 4 ? 1 : 0;
  return BASE_BITS + Math.min(MOST_EXTRA_BITS, byCount + Math.floor(wrongCodes / 3));
}

const needed = () => new APIError('PRECONDITION_REQUIRED', {
  code: 'BROWSER_CHECK_NEEDED', message: 'The check of this browser is missing, too old or already used. Try again.',
});

export const browserCheck = () =>
  ({
    id: 'browser-check',
    endpoints: {
      browserCheck: createAuthEndpoint('/browser-check', { method: 'POST', body: z.object({ purpose: z.enum(PURPOSES) }) }, async (ctx) => {
        const { purpose } = ctx.body;
        const current = isCode(purpose) ? await getSessionFromCtx(ctx) : null;
        const wrongCodes = current ? await wrongCodesOf(ctx.context.adapter, current.user.id) : 0;
        const { who, most, where } = await whoTries(ctx, purpose);
        const { count, endsAt } = await triesOf(ctx.context.secret, who);
        // Said before the browser does any work.
        if (count >= most) throw haveToWait('TOO_MANY_TRIES', `Too many tries ${where}.`, endsAt);
        const bits = bitsNeeded(count, most, wrongCodes);
        return ctx.json({ task: newTask(ctx.context.secret, purpose, bits), bits, parts: PARTS });
      }),
    },
    hooks: {
      before: [
        {
          matcher: (ctx) => purposeOf(ctx.path ?? '') !== null,
          handler: createAuthMiddleware(async (ctx) => {
            const purpose = purposeOf(ctx.path)!;
            const current = isCode(purpose) ? await getSessionFromCtx(ctx) : null;
            // Without a sign-in there is no account to give a code for.
            if (isCode(purpose) && !current) throw new APIError('UNAUTHORIZED', { message: 'Unauthorized' });
            const { secret } = ctx.context;
            const solved = readSolved(secret, purpose, ctx.headers?.get(CHECK_HEADER));
            if (!solved || !(await useOnce(solved.id, solved.until))) throw needed();
            await removeOldRows();

            const { who, most, where } = await whoTries(ctx, purpose);
            const { count, endsAt } = await countTryOf(secret, who);
            if (count > most) {
              if (count === most + 1) await recordFailedSignIn('too_many_tries', { userId: current?.user.id });
              throw haveToWait('TOO_MANY_TRIES', `Too many tries ${where}.`, endsAt);
            }
            // Easy tasks may have been collected before the tries that made it harder.
            const wrongCodes = current ? await wrongCodesOf(ctx.context.adapter, current.user.id) : 0;
            if (solved.bits < bitsNeeded(count - 1, most, wrongCodes)) throw needed();
          }),
        },
      ],
      after: [
        {
          matcher: (ctx) => { const purpose = purposeOf(ctx.path ?? ''); return purpose !== null && isCode(purpose); },
          handler: createAuthMiddleware(async (ctx) => {
            if (isAPIError(ctx.context.returned) || (await knownBrowser(ctx))) return;
            const { name, attributes } = knownCookie(ctx);
            await ctx.setSignedCookie(name, randomUUID(), ctx.context.secret, attributes);
          }),
        },
      ],
    },
  }) satisfies BetterAuthPlugin;
