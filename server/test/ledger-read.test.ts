import { afterEach, describe, expect, it } from 'bun:test';
import { ledgerRead } from '../src/ledger/ledger-read.js';

const real = globalThis.fetch;
const answer = (fetcher: () => Promise<Response>) => {
  globalThis.fetch = fetcher as unknown as typeof fetch;
};

describe('ledgerRead', () => {
  afterEach(() => {
    globalThis.fetch = real;
  });

  it('answers 503, not an empty result, when the ledger is down or failing', async () => {
    answer(async () => {
      throw new TypeError('connect ECONNREFUSED');
    });
    await expect(ledgerRead('/anchor/tx-history')).rejects.toMatchObject({ statusCode: 503 });
    answer(async () => new Response('boom', { status: 500 }));
    await expect(ledgerRead('/anchor/tx-history')).rejects.toMatchObject({ statusCode: 503 });
  });

  it('returns null for a missing entry and the body otherwise', async () => {
    answer(async () => new Response('{}', { status: 404 }));
    expect(await ledgerRead('/anchor/proof/x')).toBeNull();
    answer(async () => new Response('{"intact":false}'));
    expect(await ledgerRead<{ intact: boolean }>('/anchor/verify-chain')).toEqual({ intact: false });
  });
});
