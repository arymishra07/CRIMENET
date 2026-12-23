import { describe, expect, it, mock } from 'bun:test';

const rows = new Map<string, { storageKey: string }>();
let uploads = 0;

mock.module('../lib/db.js', () => ({
  default: {
    evidenceArtifact: {
      findUnique: async ({ where }: { where: { storageKey: string } }) => rows.get(where.storageKey) ?? null,
      create: async ({ data }: { data: { storageKey: string } }) => {
        if (rows.has(data.storageKey)) throw new Error('Unique constraint failed');
        rows.set(data.storageKey, data);
        return data;
      },
    },
  },
}));
mock.module('../storage/object-store.js', () => ({ uploadStream: async () => void uploads++ }));
mock.module('../ledger/ledger-client.service.js', () => ({ anchorOnLedger: async () => null }));

const { createAndAnchorArtifact } = await import('./artifact.js');

describe('keeping what was read from a file', () => {
  it('keeps one copy when the file is read again and says the same', async () => {
    const first = await createAndAnchorArtifact('ev', 'OCR_TEXT', 'same words', 'tool', '1');
    const second = await createAndAnchorArtifact('ev', 'OCR_TEXT', 'same words', 'tool', '1');
    expect(second.storageKey).toBe(first.storageKey);
    expect([rows.size, uploads]).toEqual([1, 1]);
  });
});
