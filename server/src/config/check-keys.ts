/**
 * `bun run check:keys`: does each third-party setting that is filled in actually work?
 * One small real call per service. Key values are never returned or printed.
 */
import type { Env } from './env-schema.js';
import { discoveryAddress, featureState, type FeatureName } from './features.js';

export type KeyStatus = 'ok' | 'failed' | 'not_set' | 'unverified';

export interface KeyResult {
  name: string;
  status: KeyStatus;
  detail: string;
}

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

const unset = (name: string, missing: string[]): KeyResult => ({ name, status: 'not_set', detail: `set ${missing.join(', ')}` });

const bearer = (key: string | undefined): Record<string, string> => (key ? { Authorization: `Bearer ${key}` } : {});

const trim = (url: string) => url.replace(/\/$/, '');

async function call(name: string, fetcher: Fetch, url: string, init: RequestInit, ok: (res: Response) => Promise<KeyResult>): Promise<KeyResult> {
  try {
    const res = await fetcher(url, { ...init, signal: AbortSignal.timeout(15000) });
    if (res.status === 401 || res.status === 403) return { name, status: 'failed', detail: `the key was rejected (HTTP ${res.status})` };
    if (!res.ok) return { name, status: 'failed', detail: `the service answered HTTP ${res.status}` };
    return await ok(res);
  } catch (err) {
    return { name, status: 'failed', detail: `no answer from ${new URL(url).host} (${err instanceof Error ? err.name : 'error'})` };
  }
}

type Check = (env: Env, fetcher: Fetch) => Promise<KeyResult>;

function guarded(name: string, feature: FeatureName, run: Check): Check {
  return async (env, fetcher) => {
    const state = featureState(env, feature);
    return state.configured ? run(env, fetcher) : unset(name, state.missing);
  };
}

const llm = guarded('Language model', 'llm', (env, fetcher) => {
  const url = `${trim(env.LLM_BASE_URL ?? 'https://api.openai.com/v1')}/models`;
  return call('Language model', fetcher, url, { headers: bearer(env.LLM_API_KEY) }, async (res) => {
    const body = (await res.json()) as { data?: { id: string }[] };
    const ids = new Set((body.data ?? []).map((m) => m.id));
    const absent = [env.LLM_MODEL_FAST, env.LLM_MODEL_STRONG].filter((m) => ids.size > 0 && !ids.has(m));
    return absent.length
      ? { name: 'Language model', status: 'failed', detail: `the key works, but the endpoint does not list: ${absent.join(', ')}` }
      : { name: 'Language model', status: 'ok', detail: 'key accepted' };
  });
});

const embeddings = guarded('Embeddings', 'embeddings', (env, fetcher) => {
  const url = `${trim(env.EMBEDDING_BASE_URL ?? 'https://api.openai.com/v1')}/embeddings`;
  const init = {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...bearer(env.EMBEDDING_API_KEY ?? env.LLM_API_KEY) },
    body: JSON.stringify({ model: env.EMBEDDING_MODEL, input: ['ping'], dimensions: env.EMBEDDING_DIM }),
  };
  return call('Embeddings', fetcher, url, init, async (res) => {
    const body = (await res.json()) as { data?: { embedding: number[] }[] };
    const got = body.data?.[0]?.embedding.length ?? 0;
    return got === env.EMBEDDING_DIM
      ? { name: 'Embeddings', status: 'ok', detail: `${got} dimensions` }
      : { name: 'Embeddings', status: 'failed', detail: `the model returned ${got} dimensions; EMBEDDING_DIM is ${env.EMBEDDING_DIM}` };
  });
});

const pinecone: Check = async (env, fetcher) => {
  if (env.VECTOR_STORE !== 'pinecone') return { name: 'Pinecone', status: 'not_set', detail: 'not used (VECTOR_STORE=pgvector)' };
  const state = featureState(env, 'pinecone');
  if (!state.configured) return unset('Pinecone', state.missing);
  const url = `https://api.pinecone.io/indexes/${encodeURIComponent(env.PINECONE_INDEX_NAME!)}`;
  const headers = { 'Api-Key': env.PINECONE_API_KEY!, 'X-Pinecone-API-Version': '2025-04' };
  return call('Pinecone', fetcher, url, { headers }, async () => ({ name: 'Pinecone', status: 'ok', detail: 'index found' }));
};

const google = guarded('Google sign-in', 'googleSignIn', async (env) =>
  env.GOOGLE_CLIENT_ID!.endsWith('.apps.googleusercontent.com')
    ? { name: 'Google sign-in', status: 'unverified', detail: 'set; only a real sign-in in the browser can prove it' }
    : { name: 'Google sign-in', status: 'failed', detail: 'GOOGLE_CLIENT_ID should end in .apps.googleusercontent.com' },
);

const oidc = guarded('OIDC sign-in', 'oidcSignIn', (env, fetcher) =>
  call('OIDC sign-in', fetcher, discoveryAddress(env.OIDC_ISSUER!), {}, async () => ({
    name: 'OIDC sign-in',
    status: 'unverified',
    detail: 'issuer found; only a real sign-in can prove the client secret',
  })),
);

export async function checkKeys(env: Env, fetcher: Fetch = fetch): Promise<KeyResult[]> {
  return Promise.all([llm, embeddings, pinecone, google, oidc].map((check) => check(env, fetcher)));
}
