/**
 * What DEPLOYMENT_PROFILE=private asks for on top of the rules for production (pure, no side effects). A private
 * installation that is half set up would run with a feature silently off, so it does not start at all.
 */
import { hostOf, isInBoundary } from './boundary.js';
import type { Env } from './env-schema.js';

/** Shorter ones can be guessed. `openssl rand -hex 32` makes 64 characters. */
const SECRET_LENGTH = 32;
const SECRETS = [
  'BETTER_AUTH_SECRET', 'INTERNAL_SERVICE_KEY', 'GATEWAY_SECRET_TOKEN', 'S3_SECRET_ACCESS_KEY', 'NEO4J_PASSWORD', 'WATERMARK_HMAC_SECRET',
  'COI_PEPPER', 'INNGEST_EVENT_KEY', 'INNGEST_SIGNING_KEY',
] as const;

export function privateProfileProblems(env: Env): Array<[keyof Env, string]> {
  const wrong: Array<[keyof Env, string]> = [];
  const refuse = (key: keyof Env, message: string) => void wrong.push([key, `private profile: ${message}`]);

  if (env.NODE_ENV !== 'production') refuse('NODE_ENV', 'must be production');
  if (env.EXTERNAL_PROVIDER_ALLOWED_CLASSIFICATIONS !== 'NONE') refuse('EXTERNAL_PROVIDER_ALLOWED_CLASSIFICATIONS', 'must be NONE');
  if (env.EGRESS_MODE === 'open') refuse('EGRESS_MODE', 'must be restricted or airgapped');
  if (env.VECTOR_STORE !== 'pgvector') refuse('VECTOR_STORE', 'must be pgvector');
  if (env.RERANKER_PROVIDER === 'pinecone') refuse('RERANKER_PROVIDER', 'must be none or http');
  if (env.CLAUDE_FEATURES) refuse('CLAUDE_FEATURES', 'must be empty: the second reader works outside the network');
  // Without an address the library would use its vendor's.
  if (env.LLM_API_KEY && !env.LLM_BASE_URL) refuse('LLM_BASE_URL', 'LLM_API_KEY is set, so this must name a model server inside the network');
  if (env.EMBEDDING_API_KEY && !env.EMBEDDING_BASE_URL && !env.LLM_BASE_URL) refuse('EMBEDDING_BASE_URL', 'EMBEDDING_API_KEY is set, so this must name a model server inside the network');
  for (const key of ['LLM_BASE_URL', 'EMBEDDING_BASE_URL', 'RERANKER_BASE_URL'] as const) {
    if (env[key] && !isInBoundary(hostOf(env[key]), env.IN_BOUNDARY_HOSTS)) refuse(key, 'its host is not in IN_BOUNDARY_HOSTS');
  }

  if (!env.CLAMAV_HOST) refuse('CLAMAV_HOST', 'a virus scanner is required');
  if (!env.EXPORT_SIGNING_PRIVATE_KEY) refuse('EXPORT_SIGNING_PRIVATE_KEY', 'required, or case exports would not be signed');
  const google = env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET;
  if (!google && !(env.OIDC_ISSUER && env.OIDC_CLIENT_ID && env.OIDC_CLIENT_SECRET)) {
    refuse('OIDC_ISSUER', 'nobody could sign in: set OIDC_ISSUER, OIDC_CLIENT_ID and OIDC_CLIENT_SECRET, or the two GOOGLE_CLIENT settings');
  }

  if (!env.TRUST_PROXY) refuse('TRUST_PROXY', 'must be true, behind a reverse proxy with TLS');
  for (const key of ['BETTER_AUTH_URL', 'CLIENT_URL', 'CORS_ORIGINS'] as const) {
    if (!env[key].split(',').every((address) => address.trim().startsWith('https://'))) refuse(key, 'must begin with https://');
  }

  const seen = new Map<string, string>();
  for (const key of SECRETS) {
    const value = env[key];
    if (!value || value.length < SECRET_LENGTH) {
      refuse(key, `must be at least ${SECRET_LENGTH} characters`);
      continue;
    }
    const other = seen.get(value);
    if (other) refuse(key, `has the same value as ${other}`);
    seen.set(value, key);
  }
  return wrong;
}
