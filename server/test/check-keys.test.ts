import { describe, expect, it } from 'bun:test';
import { checkKeys } from '../src/config/check-keys.js';
import { envSchema } from '../src/config/env-schema.js';

const base = {
  LLM_MODEL_FAST: 'small',
  LLM_MODEL_STRONG: 'big',
  EMBEDDING_MODEL: 'embed',
  EMBEDDING_DIM: 3,
  VECTOR_STORE: 'pgvector',
} as unknown as ReturnType<typeof envSchema.parse>;

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const byName = async (env: typeof base, fetcher: Parameters<typeof checkKeys>[1]) =>
  Object.fromEntries((await checkKeys(env, fetcher)).map((r) => [r.name, r]));

describe('checkKeys', () => {
  it('calls nothing and reports not_set when no key is filled in', async () => {
    let calls = 0;
    const results = await checkKeys(base, async () => {
      calls++;
      return json(200, {});
    });
    expect(calls).toBe(0);
    expect(results.every((r) => r.status === 'not_set')).toBe(true);
  });

  it('reports a rejected key without echoing it', async () => {
    const results = await byName({ ...base, LLM_API_KEY: 'sk-secret-value' }, async () => json(401, { error: 'bad' }));
    expect(results['Language model']!.status).toBe('failed');
    expect(results['Embeddings']!.status).toBe('failed');
    expect(JSON.stringify(results)).not.toContain('sk-secret-value');
  });

  it('accepts a working key and catches a wrong embedding size', async () => {
    const fetcher = async (url: string) =>
      url.endsWith('/models') ? json(200, { data: [{ id: 'small' }, { id: 'big' }] }) : json(200, { data: [{ embedding: [1, 2] }] });
    const results = await byName({ ...base, LLM_API_KEY: 'k' }, fetcher);
    expect(results['Language model']!.status).toBe('ok');
    expect(results['Embeddings']).toMatchObject({ status: 'failed', detail: 'the model returned 2 dimensions; EMBEDDING_DIM is 3' });
  });
});
