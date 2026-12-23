/**
 * The model key goes to the model's endpoint only.
 */
import { describe, it, expect, vi, beforeEach } from 'bun:test';

const env: Record<string, unknown> = {};
const sent = vi.fn(async (_url: string, _init: { headers: Record<string, string> }) =>
  Response.json({ data: [{ index: 0, embedding: [0.1] }] }),
);
vi.mock('../env.js', () => ({ env }));
vi.mock('../utils/fetch.js', () => ({ safeFetch: sent }));
vi.mock('../config/features.js', () => ({ featureState: () => ({ configured: true, missing: [] }) }));

import { OpenAIEmbeddingProvider } from './embedding.provider.js';

async function request() {
  await new OpenAIEmbeddingProvider().embed(['text']);
  const [url, init] = sent.mock.calls[0]!;
  return { url, authorization: init.headers.Authorization };
}

beforeEach(() => {
  sent.mockClear();
  for (const key of Object.keys(env)) delete env[key];
});

describe('OpenAIEmbeddingProvider', () => {
  it('follows the model endpoint and its key when nothing else is set', async () => {
    Object.assign(env, { LLM_API_KEY: 'model-key', LLM_BASE_URL: 'https://models.example/v1/' });
    expect(await request()).toEqual({
      url: 'https://models.example/v1/embeddings',
      authorization: 'Bearer model-key',
    });
  });

  it('does not send the model key to a different endpoint', async () => {
    Object.assign(env, { LLM_API_KEY: 'model-key', EMBEDDING_BASE_URL: 'http://embeddings/v1' });
    expect(await request()).toEqual({ url: 'http://embeddings/v1/embeddings', authorization: undefined });
  });

  it('uses the embedding key where one is given', async () => {
    Object.assign(env, { LLM_API_KEY: 'model-key', EMBEDDING_API_KEY: 'own', EMBEDDING_BASE_URL: 'http://e/v1' });
    expect((await request()).authorization).toBe('Bearer own');
  });
});
