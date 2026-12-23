/** The words for what protects a person. What each kind means is decided by the server. */
import type { components } from '@/lib/api/generated-types';

export type Protection = components['schemas']['PersonProtection'];
export type Kind = Protection['sensitivity'];
export type Standing = Pick<Protection, 'sensitivity' | 'under18'>;

export const KINDS: Array<{ kind: Kind; words: string }> = [
  { kind: 'NONE', words: 'None of these' },
  { kind: 'VICTIM_SEXUAL_OFFENCE', words: 'Victim of a sexual offence' },
  { kind: 'CHILD_IN_CONFLICT', words: 'Child in conflict with the law' },
  { kind: 'CHILD_VICTIM_WITNESS', words: 'Child who is a victim or a witness' },
];

export function standingWords({ sensitivity, under18 }: { sensitivity: string; under18: boolean }): string {
  const kind = sensitivity === 'NONE' ? null : (KINDS.find((one) => one.kind === sensitivity)?.words ?? 'Protected');
  if (!kind) return under18 ? 'Under 18' : 'Not marked';
  return under18 ? `${kind}, under 18` : kind;
}

/** The server asks for a reason and a fresh code for this. Another kind in place of the first one counts as well. */
export const takesAway = (from: Standing, to: Standing): boolean =>
  (from.sensitivity !== 'NONE' && to.sensitivity !== from.sensitivity) || (from.under18 && !to.under18);
