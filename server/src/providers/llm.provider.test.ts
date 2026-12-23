/**
 * The configured key and model actually reach the client that makes the calls.
 */
import { describe, it, expect, vi } from 'bun:test';

const env = {
  LLM_API_KEY: 'model-key',
  LLM_BASE_URL: 'https://models.example/v1',
  LLM_MODEL_FAST: 'small-model',
  LLM_MODEL_STRONG: 'big-model',
  LLM_MAX_RETRIES: 0,
  LLM_TIMEOUT_MS: 1000,
};
vi.mock('../env.js', () => ({ env }));
vi.mock('../config/features.js', () => ({ featureState: () => ({ configured: true, missing: [] }) }));

const sent: Array<{ url: string; authorization: string | null; model: string }> = [];
vi.mock('../utils/fetch.js', () => ({
  safeFetch: async (url: string, init: RequestInit) => {
    sent.push({
      url: String(url),
      authorization: new Headers(init.headers).get('authorization'),
      model: JSON.parse(String(init.body)).model,
    });
    return Response.json({
      id: 'x',
      object: 'chat.completion',
      created: 0,
      model: 'small-model',
      choices: [{ index: 0, message: { role: 'assistant', content: 'ready' }, finish_reason: 'stop' }],
    });
  },
}));

import { DefaultLLMProvider } from './llm.provider.js';

describe('DefaultLLMProvider', () => {
  it('sends the configured key and model to the configured endpoint', async () => {
    const reply = await new DefaultLLMProvider().getHarnessLlm().invoke('hello');

    expect(reply.content).toBe('ready');
    expect(sent).toEqual([
      { url: 'https://models.example/v1/chat/completions', authorization: 'Bearer model-key', model: 'small-model' },
    ]);
  });
});
