/**
 * What a session must meet, in one place: the API, the sign-in endpoints and the check before a
 * privileged action all ask here.
 */
import { env } from '../env.js';
import { isSampleAccount } from './dev-accounts.js';

/** How long a second-factor code counts as fresh for a privileged action. */
export const FRESH_FOR_MS = 10 * 60_000;

type Time = Date | string | null | undefined;

export interface SessionTimes {
  createdAt: Time;
  updatedAt: Time;
  twoFactorVerifiedAt?: Time;
  /** Set with the first code of a sign-in when the authenticator is overdue or a new one was demanded. */
  mustReplaceAuthenticator?: boolean | null;
}

export interface SessionOwner {
  email?: string | null;
  banned?: boolean | null;
  twoFactorEnabled?: boolean | null;
}

export interface SessionEnd {
  error: 'SESSION_EXPIRED' | 'SESSION_IDLE_TIMEOUT' | 'ACCOUNT_SUSPENDED' | 'SAMPLE_ACCOUNT_OFF';
  message: string;
}

/** A missing time gives NaN, which is within no limit. */
const age = (time: Time, now: number) => now - (time ? new Date(time).getTime() : NaN);

/** Why the session is over, or null while it may go on. `updatedAt` is the time of the last user activity. */
export function sessionEnd(session: SessionTimes, user: SessionOwner, now = Date.now()): SessionEnd | null {
  if (user.banned) return { error: 'ACCOUNT_SUSPENDED', message: 'This account is suspended.' };
  if (!env.AUTH_DEV_LOGIN && isSampleAccount(user.email)) {
    return { error: 'SAMPLE_ACCOUNT_OFF', message: 'Sample accounts are turned off.' };
  }
  if (!(age(session.createdAt, now) <= env.SESSION_MAX_HOURS * 3_600_000)) {
    return { error: 'SESSION_EXPIRED', message: 'Session has reached its maximum length. Sign in again.' };
  }
  if (!(age(session.updatedAt, now) <= env.SESSION_IDLE_MINUTES * 60_000)) {
    return { error: 'SESSION_IDLE_TIMEOUT', message: 'Session expired due to inactivity.' };
  }
  return null;
}

/** An account that has set up a second factor is asked for it even where the setting is off. */
export const needsSecondFactor = (user: SessionOwner) => env.REQUIRE_MFA || user.twoFactorEnabled === true;

export const gaveSecondFactor = (session: SessionTimes, user: SessionOwner) =>
  user.twoFactorEnabled === true && Boolean(session.twoFactorVerifiedAt);

export const gaveSecondFactorRecently = (session: SessionTimes, user: SessionOwner, now = Date.now()) =>
  gaveSecondFactor(session, user) && age(session.twoFactorVerifiedAt, now) <= FRESH_FOR_MS;

export const SECOND_FACTOR_NEEDED = {
  error: 'MFA_REQUIRED',
  message: 'Enter the code from your authenticator app to continue.',
} as const;

export const FRESH_CODE_NEEDED = {
  error: 'STEP_UP_REQUIRED',
  message: 'Confirm it is you: enter a new code from your authenticator app, then try again.',
} as const;

export const NEW_AUTHENTICATOR_NEEDED = {
  error: 'NEW_AUTHENTICATOR_REQUIRED',
  message: 'Change your authenticator app to continue. The old one works until the new one is confirmed.',
} as const;

/** The step a signed-in session has not finished yet, or null when it may go on. */
export function signInStillNeeds(session: SessionTimes, user: SessionOwner) {
  if (!needsSecondFactor(user)) return null;
  if (!gaveSecondFactor(session, user)) return SECOND_FACTOR_NEEDED;
  return session.mustReplaceAuthenticator ? NEW_AUTHENTICATOR_NEEDED : null;
}
