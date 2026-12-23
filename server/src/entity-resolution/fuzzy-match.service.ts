import { distance } from 'fastest-levenshtein';

/**
 * Returns a normalized fuzzy match score between 0 and 1.
 * 1 means identical, 0 means completely different.
 */
export function getFuzzyScore(a: string, b: string): number {
  if (!a || !b) return 0;
  
  const aLower = a.toLowerCase().trim();
  const bLower = b.toLowerCase().trim();
  
  if (aLower === bLower) return 1;

  const maxLength = Math.max(aLower.length, bLower.length);
  if (maxLength === 0) return 0;

  const dist = distance(aLower, bLower);
  return 1 - (dist / maxLength);
}
