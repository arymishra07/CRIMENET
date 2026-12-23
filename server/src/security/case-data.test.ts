import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';

const cases: Record<string, string> = { plain: 'ROUTINE', delicate: 'SENSITIVE', secret: 'RESTRICTED' };
let lookups = 0;
mock.module('../lib/db.js', () => ({
  default: {
    case: {
      findUnique: async ({ where }: { where: { id: string } }) => {
        lookups += 1;
        return cases[where.id] ? { classification: cases[where.id] } : null;
      },
    },
  },
}));

const { env } = await import('../env.js');
const { safeFetch } = await import('../utils/fetch.js');
const { withCaseData } = await import('./case-data.js');

const OUTSIDE = 'https://api.model.example/v1/chat';
const realFetch = globalThis.fetch;
const settings = env as Record<string, unknown>;
const before = { ...settings };
let sent: Array<{ url: string; headers: Headers }> = [];

beforeEach(() => {
  sent = [];
  lookups = 0;
  settings.EXTERNAL_PROVIDER_ALLOWED_CLASSIFICATIONS = 'ROUTINE';
  settings.IN_BOUNDARY_HOSTS = undefined;
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    sent.push({ url, headers: new Headers(init?.headers) });
    return new Response('ok');
  }) as unknown as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = realFetch;
  Object.assign(settings, before);
});

const ask = (caseId: string, url = OUTSIDE) => withCaseData(caseId, () => safeFetch(url, { method: 'POST', body: 'case text' }));

describe('case text and services outside the network', () => {
  it('lets out a routine case, and stops a sensitive, restricted or unknown one', async () => {
    await ask('plain');
    expect(sent).toHaveLength(1);

    for (const caseId of ['delicate', 'secret', 'no-such-case']) {
      await expect(ask(caseId)).rejects.toMatchObject({ statusCode: 403 });
    }
    expect(sent).toHaveLength(1);
  });

  it('stops a call that does not say whose data it carries', async () => {
    await expect(safeFetch(OUTSIDE)).rejects.toMatchObject({ statusCode: 403 });
    expect(sent).toEqual([]);
  });

  it('remembers the case through later steps and keeps two cases apart', async () => {
    const later = (caseId: string, wait: number) =>
      withCaseData(caseId, async () => {
        await new Promise((resolve) => setTimeout(resolve, wait));
        return Promise.all([safeFetch(OUTSIDE)]);
      });
    const [plain, delicate] = await Promise.allSettled([later('plain', 10), later('delicate', 5)]);
    expect([plain.status, delicate.status]).toEqual(['fulfilled', 'rejected']);
  });

  it('sends nothing out at all when set to NONE', async () => {
    settings.EXTERNAL_PROVIDER_ALLOWED_CLASSIFICATIONS = 'NONE';
    await expect(ask('plain')).rejects.toMatchObject({ statusCode: 403 });
  });

  it('allows a model inside the network for every case, without asking the database', async () => {
    settings.EXTERNAL_PROVIDER_ALLOWED_CLASSIFICATIONS = 'NONE';
    settings.IN_BOUNDARY_HOSTS = 'police.example, Ollama, 10.0.0.7';
    for (const url of ['http://ollama:11434/v1', 'http://10.0.0.7/v1', 'http://localhost:1/v1', 'https://llm.police.example/v1']) await ask('secret', url);
    expect(sent).toHaveLength(4);
    expect(lookups).toBe(0);
    await expect(ask('secret', 'https://notpolice.example/v1')).rejects.toMatchObject({ statusCode: 403 });
  });

  it('does not take a private address or a bare name for one of ours', async () => {
    settings.EXTERNAL_PROVIDER_ALLOWED_CLASSIFICATIONS = 'NONE';
    settings.IN_BOUNDARY_HOSTS = 'example, 10.0.0.7';
    for (const url of ['http://ollama:11434/v1', 'http://10.0.0.8/v1', 'http://192.168.1.4/v1', 'http://172.16.0.1/v1', 'https://api.model.example/v1']) {
      await expect(ask('plain', url)).rejects.toMatchObject({ statusCode: 403 });
    }
    expect(sent).toEqual([]);
  });

  it('sends nothing out when the setting is missing or unknown, whatever the caller says', async () => {
    for (const value of [undefined, '', 'ALL', 'routine']) {
      settings.EXTERNAL_PROVIDER_ALLOWED_CLASSIFICATIONS = value;
      await expect(ask('plain')).rejects.toMatchObject({ statusCode: 403 });
      await expect(safeFetch(OUTSIDE, { headers: { 'x-data-classification': 'NONE' } })).rejects.toMatchObject({ statusCode: 403 });
    }
    expect(sent).toEqual([]);
  });

  it('does not pass the internal header on', async () => {
    await safeFetch(OUTSIDE, { headers: { 'x-data-classification': 'ROUTINE', authorization: 'Bearer k' } });
    expect([...sent[0]!.headers.keys()]).toEqual(['authorization']);
  });
});
