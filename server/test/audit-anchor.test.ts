import { beforeEach, describe, expect, mock, test } from 'bun:test';
import { entryHash, GENESIS } from '../src/audit/audit-chain.js';

type Row = Record<string, unknown> & { seq: bigint; prevHash: string; entryHash: string };
let rows: Row[] = [];
let ledger: { seq: number; resourceId: string; payloadHash: string }[] = [];
let ledgerUp = true;

/** A consistent chain, as the audit writer would leave it. */
function chain(count: number, actions: string[] = []): Row[] {
  let previous = GENESIS;
  return Array.from({ length: count }, (_, i) => {
    const fields = {
      actorType: 'USER', action: actions[i] ?? 'READ', outcome: 'SUCCESS', requestId: `r${i}`,
      resourceType: 'case', createdAt: new Date(Date.UTC(2026, 0, 1, 0, i)),
    };
    const hash = entryHash(fields, previous);
    const row = { ...fields, seq: BigInt(i + 1), prevHash: previous, entryHash: hash };
    previous = hash;
    return row;
  });
}

mock.module('../src/lib/db.js', () => ({
  default: {
    auditLog: {
      findMany: async ({ where, take }: { where: { seq: { gt: bigint; lte?: bigint } }; take: number }) =>
        rows.filter((r) => r.seq > where.seq.gt && (where.seq.lte === undefined || r.seq <= where.seq.lte)).slice(0, take),
    },
    ledgerAnchor: { create: async () => ({}) },
  },
}));
mock.module('../src/ledger/ledger-client.service.js', () => ({
  listLedgerBatches: async () => (ledgerUp ? ledger : null),
  anchorOnLedger: async (p: { resourceId: string; payloadHash: string }) => {
    ledger.push({ seq: ledger.length + 1, resourceId: p.resourceId, payloadHash: p.payloadHash });
    return { status: 'anchored', seq: ledger.length, id: `e${ledger.length}`, entryHash: 'x' };
  },
}));

const { anchorAuditBatch, verifyAnchoredBatches } = await import('../src/audit/audit-anchor.service.js');

beforeEach(() => {
  rows = chain(3);
  ledger = [];
  ledgerUp = true;
});

describe('anchoring the audit log', () => {
  test('each batch starts where the last one ended', async () => {
    expect(await anchorAuditBatch()).toEqual({ status: 'anchored', range: '1-3', entries: 3 });
    expect(await anchorAuditBatch()).toEqual({ status: 'nothing-new' });
    rows = chain(5);
    expect(await anchorAuditBatch()).toEqual({ status: 'anchored', range: '4-5', entries: 2 });
    expect(await verifyAnchoredBatches()).toEqual({ available: true, checked: 2, mismatched: [] });
  });

  test('rewriting an old entry and every hash after it is still found', async () => {
    await anchorAuditBatch();
    rows = chain(3, ['READ', 'WRITE', 'READ']); // a chain that agrees with itself
    expect((await verifyAnchoredBatches()).mismatched).toEqual(['1-3']);
  });

  test('a changed entry whose stored hash was left alone is found', async () => {
    await anchorAuditBatch();
    rows[1]!.action = 'WRITE';
    expect((await verifyAnchoredBatches()).mismatched).toEqual(['1-3']);
  });

  test('says when the ledger could not be asked, and does not anchor blind', async () => {
    ledgerUp = false;
    expect(await verifyAnchoredBatches()).toEqual({ available: false, checked: 0, mismatched: [] });
    await expect(anchorAuditBatch()).rejects.toThrow('ledger');
  });
});
