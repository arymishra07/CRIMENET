import { describe, expect, mock, test } from 'bun:test';

const written: { confidenceScore: number }[] = [];
const createMany = async ({ data }: { data: { confidenceScore: number }[] }) => {
  written.push(...data);
  return { count: data.length };
};
mock.module('../src/lib/db.js', () => ({
  default: {
    phone: { createMany: async () => ({ count: 2 }), findMany: async () => [] },
    phoneDeviceHistory: { upsert: async () => ({}), updateMany: async () => ({ count: 0 }) },
    callRecord: { createMany },
    transaction: { createMany, findMany: async () => [] },
    outboxEvent: { create: async () => ({}), createMany: async () => ({}) },
  },
}));

const { writeCdrBatch, writeTxBatch } = await import('../src/importers/writer.js');

const at = new Date('2026-01-01T10:00:00Z');

describe('the weight of an imported record follows its source', () => {
  test('a call record and a bank entry are not weighed alike', async () => {
    await writeCdrBatch(
      [{ aParty: '+919800000001', bParty: '+919800000002', callType: 'VOICE', direction: 'OUTGOING', rawRowHash: 'a', occurredAtUtc: at } as never],
      'case', { evidenceFileId: 'file' },
    );
    await writeTxBatch([{ direction: 'DEBIT', amount: 10, mode: 'UPI', rawRowHash: 'b', occurredAtUtc: at } as never], 'account', 'case', { evidenceFileId: 'file' });
    expect(written.map((row) => row.confidenceScore)).toEqual([0.9, 0.95]);
  });
});
