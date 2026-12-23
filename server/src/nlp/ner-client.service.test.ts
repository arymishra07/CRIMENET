import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { env } from '../env.js';
import { extractEntitiesAndRelations } from './ner-client.service.js';
import { transliterateIndicToLatin } from './transliterate.service.js';

/** Answers like ner-service/main.py: `{ text: string }` in, one object out, 422 otherwise. */
const realFetch = globalThis.fetch;
let bodies: unknown[] = [];
let failures: number[] = [];

beforeEach(() => {
  bodies = [];
  failures = [];
  globalThis.fetch = (async (_url: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as { text?: unknown };
    bodies.push(body);
    const forced = failures.shift();
    if (forced) return new Response('unavailable', { status: forced });
    if (typeof body.text !== 'string') {
      return Response.json({ detail: [{ loc: ['body', 'text'], msg: 'Field required' }] }, { status: 422 });
    }
    const word = body.text.split(' ')[0]!;
    return Response.json({
      entities: [{ start: 0, end: word.length, text: word, label: 'person', normalized: word, confidence: 0.9, source: 'rule' }],
      relations: [{ subject: word, predicate: 'son_of', object: 'X', evidenceSpan: null, confidence: null }],
    });
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

describe('NER client against the ner-service contract', () => {
  it('sends one { text } request per chunk and returns one result per chunk, in order', async () => {
    const results = await extractEntitiesAndRelations(['Ravi was seen', 'Meena filed it'], 1);

    expect(bodies).toEqual([{ text: 'Ravi was seen' }, { text: 'Meena filed it' }]);
    expect(results.map((r) => r.entities[0]?.text)).toEqual(['Ravi', 'Meena']);
    expect(results[0]?.relations[0]?.evidenceSpan).toBeUndefined();
  });

  it('asks for rules only where the text is a printed form', async () => {
    await extractEntitiesAndRelations([{ text: 'Complainant (a) Name', rulesOnly: true }], 1);
    expect(bodies).toEqual([{ text: 'Complainant (a) Name', rules_only: true }]);
  });

  it('asks about a few parts at a time and still answers in order', async () => {
    const answer = globalThis.fetch;
    let running = 0;
    let most = 0;
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      most = Math.max(most, ++running);
      // The first parts take longest, so answers arrive out of order.
      await new Promise((resolve) => setTimeout(resolve, 24 - 3 * bodies.length));
      running -= 1;
      return answer(url, init);
    }) as typeof fetch;

    const names = ['Asha', 'Bina', 'Chitra', 'Deepa', 'Esha', 'Farida', 'Gita'];
    const results = await extractEntitiesAndRelations(names, 1);
    expect(results.map((r) => r.entities[0]?.text)).toEqual(names);
    expect(most).toBe(3);
  });

  it('does not repeat a request the service rejected as invalid', async () => {
    failures = [422];
    await expect(extractEntitiesAndRelations(['Ravi'], 3)).rejects.toThrow(/422/);
    expect(bodies).toHaveLength(1);
  });

  it('retries when the service is briefly unavailable', async () => {
    failures = [503];
    const results = await extractEntitiesAndRelations(['Ravi'], 2);
    expect(results).toHaveLength(1);
    expect(bodies).toHaveLength(2);
  });

  it('rejects a reply that is not an extraction result', async () => {
    globalThis.fetch = (async () => Response.json([{ entities: [] }])) as unknown as typeof fetch;
    await expect(extractEntitiesAndRelations(['Ravi'], 1)).rejects.toThrow(/unexpected/i);
  });
});

describe('transliteration request', () => {
  it('declares its body as JSON, so FastAPI can read it', async () => {
    const mode = env.NODE_ENV;
    let contentType: string | null = null;
    globalThis.fetch = (async (_url: string, init?: RequestInit) => {
      contentType = new Headers(init?.headers).get('content-type');
      return Response.json({ text: 'ravi' });
    }) as typeof fetch;
    env.NODE_ENV = 'development';
    try {
      expect(await transliterateIndicToLatin('रवि')).toBe('ravi');
    } finally {
      env.NODE_ENV = mode;
    }
    expect(contentType!).toBe('application/json');
  });
});
