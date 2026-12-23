import { beforeEach, describe, expect, it, mock } from 'bun:test';

let ledger: { id: string; seq: number; status: string } | null = null;
type Row = { ledgerTxId: string | null; ledgerState?: string };
let stored: Row = { ledgerTxId: null };
let conflict = false;
let alerts: Record<string, unknown>[] = [];
let queued: Record<string, unknown>[] = [];
let anchors = 0;

mock.module('../lib/db.js', () => ({
  default: {
    securityAlert: {
      findFirst: async () => alerts[0] ?? null,
      create: async ({ data }: { data: Record<string, unknown> }) => void alerts.push(data),
    },
    outboxEvent: { create: async ({ data }: { data: Record<string, unknown> }) => void queued.push(data) },
    ledgerAnchor: { create: async () => ({ id: `anchor-${++anchors}` }) },
    evidenceFile: {
      findUnique: async () => stored,
      update: async ({ data }: { data: Partial<Row> }) => void (stored = { ...stored, ...data }),
    },
  },
}));
mock.module('./ledger-client.service.js', () => ({
  anchorOnLedger: async () => {
    if (conflict) throw new Error('TAMPER_DETECTED: another hash');
    return ledger;
  },
}));

const { anchorEvidenceFile, ledgerStateOf, retryEvidenceAnchor } = await import('./evidence-anchoring.service.js');

beforeEach(() => {
  ledger = null;
  stored = { ledgerTxId: null };
  alerts = [];
  queued = [];
  anchors = 0;
  conflict = false;
});

describe('a ledger that cannot be reached', () => {
  it('raises an alert about nobody, once, and queues a retry', async () => {
    await anchorEvidenceFile('ev-1', 'abc');
    await anchorEvidenceFile('ev-1', 'abc');
    expect(alerts).toEqual([
      expect.objectContaining({ kind: 'LEDGER_ANCHOR_FAILURE', severity: 'HIGH' }),
    ]);
    expect(alerts[0]).not.toHaveProperty('userId');
    expect(queued[0]).toMatchObject({ topic: 'ledger.anchor.retry', payload: { resourceId: 'ev-1', payloadHash: 'abc' } });
  });

  it('fails the retry while it is still down, and anchors once it is back', async () => {
    await expect(retryEvidenceAnchor('ev-1', 'abc')).rejects.toThrow('did not take');
    ledger = { id: 'l1', seq: 7, status: 'ok' };
    expect(await retryEvidenceAnchor('ev-1', 'abc')).toBe('anchored');
    expect(await retryEvidenceAnchor('ev-1', 'abc')).toBe('nothing-to-do');
    expect(anchors).toBe(1);
  });
});

describe('the state kept on the file', () => {
  it('goes from waiting to failed to recorded', async () => {
    expect(ledgerStateOf(stored)).toBe('PENDING');
    await anchorEvidenceFile('ev-1', 'abc');
    expect(ledgerStateOf(stored)).toBe('FAILED');
    ledger = { id: 'l1', seq: 7, status: 'anchored' };
    await retryEvidenceAnchor('ev-1', 'abc');
    expect(ledgerStateOf(stored)).toBe('RECORDED');
  });

  it('is a conflict when the ledger holds another fingerprint, and that is not tried again', async () => {
    conflict = true;
    await expect(anchorEvidenceFile('ev-1', 'abc')).rejects.toThrow('TAMPER_DETECTED');
    expect(ledgerStateOf(stored)).toBe('CONFLICT');
    conflict = false;
    ledger = { id: 'l1', seq: 7, status: 'anchored' };
    expect(await retryEvidenceAnchor('ev-1', 'abc')).toBe('nothing-to-do');
    expect(ledgerStateOf(stored)).toBe('CONFLICT');
  });

  it('is read from the reference on files that have no state', () => {
    expect(ledgerStateOf({ ledgerTxId: 'anchor-1' })).toBe('RECORDED');
    expect(ledgerStateOf({ ledgerTxId: null })).toBe('PENDING');
  });
});
