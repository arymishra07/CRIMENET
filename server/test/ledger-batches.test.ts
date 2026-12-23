/** All batches of a type are read, however many there are: a check of part of them would call the rest unchanged. */
import { afterEach, describe, expect, it } from 'bun:test';
import { listLedgerBatches } from '../src/ledger/ledger-client.service.js';

const real = globalThis.fetch;
afterEach(() => { globalThis.fetch = real; });
const entries = (from: number, count: number) => Array.from({ length: count }, (_, i) => ({ seq: from + i, resourceId: `r${from + i}`, payloadHash: 'h' }));
function ledger(answer: (after: number) => unknown[]) {
  const asked: number[] = [];
  globalThis.fetch = (async (input: string | URL | Request) => {
    const after = Number(new URL(input instanceof Request ? input.url : input).searchParams.get('after'));
    asked.push(after);
    return Response.json({ entries: answer(after) });
  }) as typeof fetch;
  return asked;
}

describe('reading the batches of the ledger', () => {
  it('goes on until the last page', async () => {
    const asked = ledger((after) => (after === 0 ? entries(1, 10_000) : after === 10_000 ? entries(10_001, 3) : []));
    expect((await listLedgerBatches('DIRECT_ACCESS_BATCH'))?.length).toBe(10_003);
    expect(asked).toEqual([0, 10_000]);
  });

  it('ends with an older ledger service that sends the same page again', async () => {
    ledger(() => entries(1, 10_000));
    expect((await listLedgerBatches('AUDIT_BATCH'))?.length).toBe(10_000);
  });
});
