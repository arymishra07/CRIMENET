import { env } from '../env.js';

/** Secrets this seam may hand out; all come from the validated settings in `env.ts`. */
type SecretKey = 'GATEWAY_SECRET_TOKEN' | 'INTERNAL_SERVICE_KEY';

/**
 * A thin seam for real Vault/KMS integration later.
 * Currently reads the validated settings (`env.ts`), never the raw process environment.
 */
export function getSecret(key: SecretKey): string {
  const value = env[key];
  // A hardcoded fallback for a real credential is an anti-pattern: fail loudly.
  if (!value) throw new Error(`Missing required secret: ${key}`);
  return value;
}
