/**
 * How often a way in was tried in the present quarter of an hour, and what someone is told who has
 * to wait. The counts are in the database, so all server processes share them.
 */
import { createHmac } from 'node:crypto';
import { APIError } from 'better-auth/api';
import prisma from '../lib/db.js';
import { logger } from '../utils/logger.js';

const WINDOW_MS = 15 * 60_000;
let cleanedAt = 0;

/** A row has no address and no account in it, only a value that follows from them and the secret. */
function row(secret: string, who: string, now: number) {
  const window = Math.floor(now / WINDOW_MS);
  const key = createHmac('sha256', secret).update(`crimenet/sign-in-count/v1/${window}/${who}`).digest('base64url');
  return { key, endsAt: new Date((window + 1) * WINDOW_MS) };
}

export async function triesOf(secret: string, who: string): Promise<{ count: number; endsAt: Date }> {
  const { key, endsAt } = row(secret, who, Date.now());
  const found = await prisma.signInCount.findUnique({ where: { key }, select: { count: true } });
  return { count: found?.count ?? 0, endsAt };
}

/** Counts one more and answers with the new number, in one step of the database. */
export async function countTryOf(secret: string, who: string): Promise<{ count: number; endsAt: Date }> {
  const { key, endsAt } = row(secret, who, Date.now());
  const { count } = await prisma.signInCount.upsert({ where: { key }, create: { key, count: 1, endsAt }, update: { count: { increment: 1 } } });
  return { count, endsAt };
}

/** True for the first one to use this task, also when several requests send it together. */
export async function useOnce(id: string, until: number): Promise<boolean> {
  const { count } = await prisma.usedBrowserCheck.createMany({ data: [{ id, expiresAt: new Date(until) }], skipDuplicates: true });
  return count === 1;
}

/** At most once a minute in each process. What is left over does no harm, so a failure is only logged. */
export async function removeOldRows(): Promise<void> {
  const now = Date.now();
  if (now - cleanedAt < 60_000) return;
  cleanedAt = now;
  await Promise.all([
    prisma.usedBrowserCheck.deleteMany({ where: { expiresAt: { lt: new Date(now) } } }),
    prisma.signInCount.deleteMany({ where: { endsAt: { lt: new Date(now) } } }),
  ]).catch((err) => logger.error(err, '[auth] old sign-in counts could not be removed'));
}

/** The answer to someone who has to wait, with the time in words and for the program that asked. */
export function haveToWait(code: string, what: string, until: Date): APIError {
  const seconds = Math.max(1, Math.ceil((until.getTime() - Date.now()) / 1000));
  const minutes = Math.ceil(seconds / 60);
  return new APIError(
    'TOO_MANY_REQUESTS',
    { code, message: `${what} Try again in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}.`, retryAfterSeconds: seconds },
    { 'Retry-After': String(seconds) },
  );
}
