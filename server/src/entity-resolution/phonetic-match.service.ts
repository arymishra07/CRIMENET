// Use a simple Metaphone implementation. 
// Standard metaphone lib exports a single function.
import { metaphone } from 'metaphone';

/**
 * Returns true if the phonetic representations (Metaphone) of the two names match.
 */
export function isPhoneticMatch(a: string, b: string): boolean {
  if (!a || !b) return false;
  // A name in another script has no key, and two missing keys are not a match.
  const key = metaphone(a);
  return key !== '' && key === metaphone(b);
}
