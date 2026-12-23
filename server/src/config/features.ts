/**
 * Which optional features have their settings (pure, safe to import anywhere).
 * A feature that is not configured answers "Not configured: set X"; it never crashes and
 * never returns invented results.
 */
import type { Env } from './env-schema.js';

export interface FeatureState {
  configured: boolean;
  /** Variable names still to be set. */
  missing: string[];
}

export type FeatureName =
  | 'llm'
  | 'embeddings'
  | 'vectorStore'
  | 'pinecone'
  | 'googleSignIn'
  | 'oidcSignIn'
  | 'reranker';

type Key = keyof Env;

function need(env: Env, ...keys: Key[]): FeatureState {
  const missing = keys.filter((k) => env[k] === undefined || env[k] === '') as string[];
  return { configured: missing.length === 0, missing };
}

/** OIDC_ISSUER may be the issuer, as providers name it, or the full address of its description. */
export const discoveryAddress = (issuer: string): string => `${issuer.replace(/(\/\.well-known\/openid-configuration)?\/*$/, '')}/.well-known/openid-configuration`;

/** A self-hosted OpenAI-compatible endpoint (base URL set) needs no key. */
function keyOrLocalEndpoint(baseUrl: string | undefined, key: string | undefined): FeatureState {
  return baseUrl || key ? { configured: true, missing: [] } : { configured: false, missing: ['LLM_API_KEY'] };
}

export function featureState(env: Env, name: FeatureName): FeatureState {
  switch (name) {
    case 'llm':
      return keyOrLocalEndpoint(env.LLM_BASE_URL, env.LLM_API_KEY);
    case 'embeddings':
      // Some model providers offer no embeddings; `none` says so instead of failing on each file.
      if (env.EMBEDDING_MODEL === 'none') return { configured: false, missing: ['EMBEDDING_MODEL'] };
      return keyOrLocalEndpoint(env.EMBEDDING_BASE_URL, env.EMBEDDING_API_KEY ?? env.LLM_API_KEY);
    case 'pinecone':
      return need(env, 'PINECONE_API_KEY', 'PINECONE_INDEX_NAME');
    case 'vectorStore':
      return env.VECTOR_STORE === 'pinecone' ? featureState(env, 'pinecone') : { configured: true, missing: [] };
    case 'googleSignIn':
      return need(env, 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET');
    case 'oidcSignIn':
      return need(env, 'OIDC_ISSUER', 'OIDC_CLIENT_ID', 'OIDC_CLIENT_SECRET');
    case 'reranker':
      if (env.RERANKER_PROVIDER === 'pinecone') return need(env, 'PINECONE_API_KEY');
      if (env.RERANKER_PROVIDER === 'http') return need(env, 'RERANKER_BASE_URL');
      return { configured: false, missing: ['RERANKER_PROVIDER'] };
  }
}

const ALL: FeatureName[] = ['llm', 'embeddings', 'vectorStore', 'pinecone', 'googleSignIn', 'oidcSignIn', 'reranker'];

export function featureReport(env: Env): Record<FeatureName, FeatureState> {
  return Object.fromEntries(ALL.map((n) => [n, featureState(env, n)])) as Record<FeatureName, FeatureState>;
}
