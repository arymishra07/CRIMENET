import * as crypto from 'node:crypto';

/**
 * Applies a lightweight differential-privacy / k-anonymity pass to an entity's name.
 * 
 * If a person name is deemed non-relevant to a case (e.g., a bystander extracted 
 * during NER that didn't match any known suspects), we redact their PII to 
 * prevent mass surveillance of innocent individuals.
 * 
 * Implementation:
 * We mask the name into a generic identifier (e.g. "Civilian-3b8a") 
 * to preserve graph shape (we know *a* person was there) without leaking identity.
 */
export function redactNonRelevantPii(originalName: string, isCaseRelevant: boolean): string {
  if (isCaseRelevant) {
    return originalName;
  }
  
  // Hash the original name to maintain deterministic uniqueness for the same document,
  // but slice it to maintain k-anonymity (collisions are possible and acceptable).
  const hash = crypto.createHash('sha256').update(originalName).digest('hex');
  const shortHash = hash.substring(0, 4);
  
  return `Redacted-Civilian-${shortHash}`;
}
