/** How old the sign-in secret is, from the day written beside it. Days and states only, never a value. */
import type { Env } from '../config/env-schema.js';

const DAY_MS = 86_400_000;
/** A change ends every sign-in once, so not more often than twice a year without a reason. */
export const CHANGE_AFTER_DAYS = 180;

export interface SecretStates {
  sign_in: { age_days: number | null; state: 'ok' | 'change_due' | 'not_known' };
  /** The services still accept the key before the present one. */
  service_key: { change_open: boolean };
}

type Settings = Pick<Env, 'BETTER_AUTH_SECRET_SET_ON' | 'INTERNAL_SERVICE_KEY_PREVIOUS'>;

export function secretStates(env: Settings, now = Date.now()): SecretStates {
  const setOn = env.BETTER_AUTH_SECRET_SET_ON;
  const age = setOn ? Math.floor((now - Date.parse(setOn)) / DAY_MS) : -1;
  return {
    sign_in: age < 0 ? { age_days: null, state: 'not_known' } : { age_days: age, state: age > CHANGE_AFTER_DAYS ? 'change_due' : 'ok' },
    service_key: { change_open: env.INTERNAL_SERVICE_KEY_PREVIOUS !== undefined },
  };
}
