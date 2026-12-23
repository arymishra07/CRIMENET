/** The records on the ledger: each batch follows the last one, and a record that was rewritten or taken away afterwards is found. */
import { beforeEach, describe, expect, it, mock } from 'bun:test';
import { chain, type ChainedRecord } from './record-chain.js';

let rows: ChainedRecord[] = [];
let ledger: Array<{ seq: number; resourceId: string; payloadHash: string }> | null = [];
const incidents: string[] = [];
const inRange = (seq: bigint, { gt, lte }: { gt: bigint; lte?: bigint }) => seq > gt && (lte === undefined || seq <= lte);

mock.module('../lib/db.js', () => ({ default: {
  directRecord: { findMany: async ({ where, take }: any) => rows.filter((row) => inRange(row.seq, where.seq)).slice(0, take) },
  ledgerAnchor: { create: async () => undefined },
} }));
mock.module('../ledger/ledger-client.service.js', () => ({
  listLedgerBatches: async () => ledger,
  anchorOnLedger: async ({ resourceId, payloadHash }: any) => { const seq = (ledger!.at(-1)?.seq ?? 0) + 3; ledger!.push({ seq, resourceId, payloadHash }); return { id: `l${seq}`, seq }; },
}));
mock.module('./incidents.js', () => ({ openOrExtend: async ({ subject }: { subject: string }) => void incidents.push(subject) }));
const { anchorRecords, verifyRecords } = await import('./record-anchor.js');

const add = (count: number) => {
  const last = rows.at(-1);
  const at = new Date('2026-12-22T10:00:00Z');
  rows.push(...chain(Array.from({ length: count }, (_, i) => ({ source: 'FILES' as const, kind: 'WRITE' as const, at, account: 'asha', target: `k${i}` })), last ? { seq: last.seq, entryHash: last.entryHash } : null, at));
};

beforeEach(async () => {
  [rows, ledger] = [[], []];
  incidents.length = 0;
  add(3);
  await anchorRecords();
  add(2);
  await anchorRecords();
});

describe('records of direct access on the ledger', () => {
  it('are put there in batches without a hole between them, and only when there are new ones', async () => {
    expect(ledger!.map((entry) => entry.resourceId)).toEqual(['1-3', '4-5']);
    expect(await anchorRecords()).toEqual({ status: 'nothing-new' });
    expect(await verifyRecords()).toEqual({ records: 5, broken: [], ledgerRead: true, batches: 2, differing: [] });
    expect(incidents).toEqual([]);
  });

  it('show a record that was changed later, even when the whole chain was made to fit again', async () => {
    const made = rows.map(({ source, kind, at, account, target }) => ({ source, kind, at, account, target }));
    made[1]!.account = 'somebody';
    rows = chain(made as Parameters<typeof chain>[0], null, new Date('2026-12-22T10:00:00Z'));
    const check = await verifyRecords();
    expect(check.broken).toEqual([]);
    expect(check.differing).toContain('1-3');
    expect(incidents).toEqual(['records:CHAIN']);
  });

  it('show a record that was taken away', async () => {
    rows.splice(1, 1);
    expect((await verifyRecords()).broken.length).toBeGreaterThan(0);
    expect(incidents).toEqual(['records:CHAIN']);
  });

  it('are not called checked while the ledger cannot be read', async () => {
    ledger = null;
    expect(await verifyRecords()).toMatchObject({ ledgerRead: false, batches: 0 });
    expect(await anchorRecords().then(() => 'done', (error: Error) => error.message)).toContain('cannot be read');
  });
});
