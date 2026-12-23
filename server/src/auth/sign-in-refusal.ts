/**
 * A refused sign-in: written down, then thrown in the form that sends the browser back to the
 * sign-in page with `?error=<reason>`. The page has the words for each reason.
 */
import { APIError } from 'better-auth/api';
import { audit } from '../audit/audit.service.js';
import { logger } from '../utils/logger.js';

const REFUSALS = {
  account_suspended: 'This account is suspended.',
  access_removed: 'Access for this account has been removed.',
  not_invited: 'This account has not been invited.',
  invite_expired: 'The invitation has expired.',
  invite_used: 'The invitation has already been used.',
  email_domain: 'This email domain is not allowed.',
  sample_account_off: 'Sample accounts are turned off.',
} as const;

export type SignInRefusal = keyof typeof REFUSALS;
export const isSignInRefusal = (reason: string): reason is SignInRefusal => Object.hasOwn(REFUSALS, reason);

export async function recordFailedSignIn(reason: string, who: { userId?: string; email?: string } = {}): Promise<void> {
  await audit
    .record({
      action: 'LOGIN_FAILED',
      actorType: 'USER',
      outcome: 'DENIED',
      userId: who.userId,
      resourceType: 'user',
      resourceId: who.userId,
      // Someone who is not one of ours is not named; the domain is enough to see where tries come from.
      metadata: who.email ? { reason, emailDomain: who.email.split('@')[1] ?? null } : { reason },
    })
    // The sign-in is refused either way.
    .catch((err) => logger.error(err, '[auth] a failed sign-in could not be recorded'));
}

export async function refuseSignIn(reason: SignInRefusal, who: { userId?: string; email?: string }): Promise<never> {
  await recordFailedSignIn(reason, who);
  throw new APIError('FORBIDDEN', { code: reason, message: REFUSALS[reason] });
}
