/**
 * Changing the authenticator app without a gap. The new secret waits beside the old one until a
 * code of the new app is given; one update then puts it in place, so there is no moment with two
 * valid authenticators or none, and of two changes only one can win. The library offers no such
 * step: its own set-up refuses an account that already has an authenticator. The secret, the codes
 * and the encryption are the library's.
 *
 * secondFactor() in second-factor.plugin.ts decides which session may call these.
 */
import { createOTP } from '@better-auth/utils/otp';
import { APIError, createAuthEndpoint, getSessionFromCtx } from 'better-auth/api';
import { generateRandomString, symmetricDecrypt, symmetricEncrypt } from 'better-auth/crypto';
import qrcode from 'qrcode';
import { z } from 'zod';
import prisma from '../lib/db.js';
import { audit, logAuditAction } from '../audit/audit.service.js';
import { authenticatorOf } from './authenticator-age.js';
import { countTry } from './wrong-codes.js';

export const ISSUER = 'CrimeNet';
export const AUTHENTICATOR = '/second-factor/authenticator';
export const REPLACE_START = '/second-factor/replace/start';
export const REPLACE_CONFIRM = '/second-factor/replace/confirm';

/** Time to scan the picture. A change that is left lying is closed. */
const OPEN_FOR_MS = 10 * 60_000;
const NOT_OPEN = { pendingId: null, pendingSecret: null, pendingAt: null } as const;

const closed = () => new APIError('CONFLICT', {
  code: 'CHANGE_CLOSED', message: 'This change is no longer open. Start again. Nothing has changed: your present authenticator still works.',
});

type Context = Parameters<typeof getSessionFromCtx>[0];

async function signedIn(ctx: Context) {
  const current = await getSessionFromCtx(ctx);
  if (!current) throw new APIError('UNAUTHORIZED', { message: 'Unauthorized' });
  return current;
}

/** The form the library gives its own backup codes, which its endpoint reads back. */
const newBackupCodes = () =>
  Array.from({ length: 10 }, () => generateRandomString(10, 'a-z', '0-9', 'A-Z')).map((code) => `${code.slice(0, 5)}-${code.slice(5)}`);

/** Some apps write over an entry of the same name, and the old one is needed until the end. */
const entryName = (email: string) =>
  `${email} (from ${new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'Asia/Kolkata' }).format(new Date())})`;

export const replaceAuthenticatorEndpoints = {
  authenticatorAge: createAuthEndpoint(AUTHENTICATOR, { method: 'GET' }, async (ctx) => {
    const { user, session } = await signedIn(ctx);
    const authenticator = user['twoFactorEnabled'] === true ? await authenticatorOf(user.id) : null;
    return ctx.json(authenticator && { ...authenticator, mustReplace: session['mustReplaceAuthenticator'] === true });
  }),

  startReplacement: createAuthEndpoint(REPLACE_START, { method: 'POST' }, async (ctx) => {
    const { user } = await signedIn(ctx);
    if (user['twoFactorEnabled'] !== true) throw new APIError('BAD_REQUEST', { message: 'There is no authenticator to change.' });
    const secret = generateRandomString(32);
    const changeId = generateRandomString(32);
    await prisma.twoFactor.updateMany({
      where: { userId: user.id },
      data: { pendingId: changeId, pendingSecret: await symmetricEncrypt({ key: ctx.context.secretConfig, data: secret }), pendingAt: new Date() },
    });
    const totpURI = createOTP(secret).url(ISSUER, entryName(user.email));
    return ctx.json({ changeId, totpURI, qr: await qrcode.toDataURL(totpURI) });
  }),

  confirmReplacement: createAuthEndpoint(
    REPLACE_CONFIRM,
    { method: 'POST', body: z.object({ changeId: z.string().min(1).max(100), code: z.string().max(20) }) },
    async (ctx) => {
      const { user, session } = await signedIn(ctx);
      const userId = user.id;
      const { changeId, code } = ctx.body;
      const entry = { actorType: 'USER', userId, resourceType: 'user', resourceId: userId } as const;

      const waiting = await prisma.twoFactor.findFirst({ where: { userId, pendingId: changeId }, select: { pendingSecret: true, pendingAt: true } });
      if (!waiting?.pendingSecret || !waiting.pendingAt || Date.now() - waiting.pendingAt.getTime() > OPEN_FOR_MS) throw closed();

      await countTry(ctx.context.adapter, userId);
      const secret = await symmetricDecrypt({ key: ctx.context.secretConfig, data: waiting.pendingSecret });
      if (!(await createOTP(secret).verify(code))) {
        await audit.record({ ...entry, action: 'MFA_FAILED', outcome: 'DENIED', metadata: { method: 'new authenticator app' } });
        throw new APIError('UNAUTHORIZED', { code: 'INVALID_CODE', message: 'Wrong code. Use the one from the new entry in your app.' });
      }

      const backupCodes = newBackupCodes();
      const encryptedCodes = await symmetricEncrypt({ key: ctx.context.secretConfig, data: JSON.stringify(backupCodes) });
      const now = new Date();
      await prisma.$transaction(async (tx) => {
        const { count } = await tx.twoFactor.updateMany({
          where: { userId, pendingId: changeId },
          data: {
            ...NOT_OPEN, secret: waiting.pendingSecret!, backupCodes: encryptedCodes, setUpAt: now, dueEarlierByDays: 0, replaceDemandedAt: null,
            failedVerificationCount: 0, lockedUntil: null,
          },
        });
        if (count !== 1) throw closed();
        // Someone who was signed out or suspended in the meantime does not finish this.
        const own = await tx.session.updateMany({
          where: { id: session.id }, data: { twoFactorVerifiedAt: now, updatedAt: now, mustReplaceAuthenticator: false },
        });
        if (own.count !== 1) throw new APIError('UNAUTHORIZED', { message: 'Unauthorized' });
        await tx.session.deleteMany({ where: { userId, id: { not: session.id } } });
        // Last, and inside: a change that cannot be written down is undone.
        await logAuditAction({ ...entry, action: 'USER_UPDATE', metadata: { change: 'authenticator replaced', otherSessionsEnded: true } });
      });
      return ctx.json({ backupCodes });
    },
  ),
};
