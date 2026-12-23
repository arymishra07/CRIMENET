import type { Protection } from '../sensitive/protected-text.js';

export const UNCLEAR_TEXT = '[Left out: it may name a protected person]';
/** Free text that somebody typed: redacted, and left out where that is not certain. */
export const cleaner = ({ mask, stillNamed, withoutName }: Protection) => (text: string) => {
  const masked = mask(text);
  return withoutName > 0 || stillNamed(masked) ? UNCLEAR_TEXT : masked;
};
