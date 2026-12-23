/** One count of wrong codes per account, for every kind of code and every session. */
import type { createAuthMiddleware } from 'better-auth/api';
import { haveToWait } from './sign-in-counts.js';

const MAX_WRONG_CODES = 10;
const LOCK_MS = 15 * 60_000;

interface FactorRow {
  id: string;
  failedVerificationCount?: number | null;
  lockedUntil?: Date | string | null;
}

type Adapter = Pick<Parameters<NonNullable<Parameters<typeof createAuthMiddleware>[0]>>[0]['context']['adapter'], 'findOne' | 'incrementOne' | 'update'>;

const locked = (until: Date) => haveToWait('MFA_LOCKED', 'Too many wrong codes.', until);
const factorOf = (adapter: Adapter, userId: string) => adapter.findOne<FactorRow>({ model: 'twoFactor', where: [{ field: 'userId', value: userId }] });
const isLocked = (factor: FactorRow) => Boolean(factor.lockedUntil) && new Date(factor.lockedUntil!).getTime() > Date.now();

/** Wrong codes since the last right one. Throws while the account has to wait. */
export async function wrongCodesOf(adapter: Adapter, userId: string): Promise<number> {
  const factor = await factorOf(adapter, userId);
  if (!factor) return 0;
  if (isLocked(factor)) throw locked(new Date(factor.lockedUntil!));
  return factor.lockedUntil ? 0 : (factor.failedVerificationCount ?? 0);
}

/** Counts a code before it is looked at, so tries sent together cannot slip past the limit. */
export async function countTry(adapter: Adapter, userId: string): Promise<void> {
  const factor = await factorOf(adapter, userId);
  if (!factor) return;
  const byId = { field: 'id', value: factor.id };
  if (factor.lockedUntil) {
    if (isLocked(factor)) throw locked(new Date(factor.lockedUntil));
    await adapter.incrementOne({
      model: 'twoFactor',
      where: [byId, { field: 'lockedUntil', operator: 'lte', value: new Date() }],
      increment: {},
      set: { failedVerificationCount: 0, lockedUntil: null },
    });
  }
  const counted = await adapter.incrementOne<FactorRow>({ model: 'twoFactor', where: [byId], increment: { failedVerificationCount: 1 } });
  if ((counted?.failedVerificationCount ?? 0) <= MAX_WRONG_CODES) return;
  const until = new Date(Date.now() + LOCK_MS);
  await adapter.update({ model: 'twoFactor', where: [byId], update: { lockedUntil: until } });
  throw locked(until);
}
