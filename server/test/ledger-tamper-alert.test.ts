import { afterAll, describe, expect, mock, test } from 'bun:test';

const alerts: unknown[][] = [];
mock.module('../src/insider/system-alert.js', () => ({
  raiseSystemAlert: async (...args: unknown[]) => void alerts.push(args),
}));

const realFetch = globalThis.fetch;
globalThis.fetch = (async () => new Response(JSON.stringify({ error: 'TAMPER_DETECTED' }), { status: 409 })) as unknown as typeof fetch;
afterAll(() => {
  globalThis.fetch = realFetch;
});

const { anchorOnLedger } = await import('../src/ledger/ledger-client.service.js');

describe('a hash that contradicts the ledger', () => {
  test('raises a critical alert and is still refused', async () => {
    await expect(
      anchorOnLedger({ type: 'EVIDENCE_HASH', resourceType: 'EvidenceFile', resourceId: 'f1', payloadHash: 'a'.repeat(64) }),
    ).rejects.toThrow('TAMPER_DETECTED');
    expect(alerts).toEqual([['LEDGER_TAMPER', 'CRITICAL', 'EvidenceFile:f1', { anchorType: 'EVIDENCE_HASH', resourceId: 'f1' }]]);
  });
});
