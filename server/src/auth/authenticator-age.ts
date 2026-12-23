/** How old an authenticator app is, when it is due for replacement, and whether somebody has asked for a new one. */
import { createHash } from 'node:crypto';
import prisma from '../lib/db.js';
import { env } from '../env.js';

const DAY_MS = 24 * 60 * 60_000;
const REMIND_DAYS = 14;

export const AUTHENTICATOR_AGE = { setUpAt: true, countedFrom: true, dueEarlierByDays: true, replaceDemandedAt: true } as const;

export interface AuthenticatorAge {
  /** Empty for one that was there before this was recorded. It is then counted from the day of that update. */
  setUpAt: Date | null;
  countedFrom: Date;
  dueEarlierByDays: number;
  replaceDemandedAt: Date | null;
}

export type AuthenticatorState = 'ok' | 'due_soon' | 'overdue' | 'demanded';

/** The most that a first authenticator is brought forward: a third of the limit. */
const mostEarlier = (maxDays: number) => Math.floor(maxDays / 3);

/**
 * Whole weeks by which the first authenticators of a station fall due earlier, so that the stations
 * take turns and not everybody changes in the same days. Later ones have the full term, which keeps
 * the turns apart.
 */
export function earlierForStation(policeStationId: string | null | undefined, maxDays: number): number {
  if (!policeStationId) return 0;
  const turns = Math.floor(mostEarlier(maxDays) / 7) + 1;
  return (createHash('sha256').update(policeStationId).digest().readUInt32BE(0) % turns) * 7;
}

export function describeAuthenticator(factor: AuthenticatorAge, now = new Date()) {
  const days = env.SECOND_FACTOR_MAX_DAYS - Math.min(factor.dueEarlierByDays, mostEarlier(env.SECOND_FACTOR_MAX_DAYS));
  const due = (factor.setUpAt ?? factor.countedFrom).getTime() + days * DAY_MS;
  let state: AuthenticatorState = 'ok';
  if (factor.replaceDemandedAt) state = 'demanded';
  else if (now.getTime() >= due) state = 'overdue';
  else if (now.getTime() >= due - REMIND_DAYS * DAY_MS) state = 'due_soon';
  return {
    setUpAt: factor.setUpAt?.toISOString() ?? null,
    setUpBefore: factor.setUpAt ? null : factor.countedFrom.toISOString(),
    dueAt: new Date(due).toISOString(),
    state,
  };
}

export async function authenticatorOf(userId: string) {
  const factor = await prisma.twoFactor.findFirst({ where: { userId }, select: AUTHENTICATOR_AGE });
  return factor && describeAuthenticator(factor);
}

/** Why this account has to replace its authenticator before it does anything else, or null. */
export async function mustReplace(userId: string): Promise<'overdue' | 'demanded' | null> {
  const state = (await authenticatorOf(userId))?.state;
  return state === 'overdue' || state === 'demanded' ? state : null;
}
