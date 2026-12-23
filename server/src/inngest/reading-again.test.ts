import { beforeEach, describe, expect, it, mock } from 'bun:test';
import { workingCopies } from '../../test/helpers/working-copies.js';

let stored: { contentHash: string }[] = [];
let written = 0;
let removed = 0;
let text = 'first reading';

mock.module('../lib/db.js', () => ({
  default: {
    caseNarrativeEmbedding: {
      findMany: async () => stored,
      deleteMany: async () => void (removed++, (stored = [])),
    },
  },
}));
mock.module('../evidence/copies/working-copy.js', () => workingCopies());
mock.module('../evidence/page-readings.js', () => ({ wholeReading: async () => null, forgetReading: async () => {} }));
mock.module('../parsers/pdf/chunk-pages.js', () => ({ usePdf: async () => [] }));
mock.module('../parsers/index.js', () => ({ rawChunk: async () => [{ text, metadata: { page: 1 } }] }));
mock.module('../repositories/narrative-embedding.repository.js', () => ({
  batchCreateNarrativeEmbeddings: async (rows: { contentHash: string }[]) => void (written++, (stored = rows)),
}));
mock.module('../providers/embedding.provider.js', () => ({ computeContentHash: (value: string) => `h:${value}` }));

const { chunkAndPersistStep } = await import('./steps/chunk-and-persist.step.js');

const read = () =>
  chunkAndPersistStep({ evidenceFileId: 'ev', caseId: 'c', fileName: 'a.pdf', mimeType: 'application/pdf' });

beforeEach(() => {
  stored = [];
  written = 0;
  removed = 0;
  text = 'first reading';
});

describe('reading a file again', () => {
  it('keeps the rows of unchanged text', async () => {
    await read();
    await read();
    expect([written, removed, stored.length]).toEqual([1, 0, 1]);
  });

  it('replaces the rows of changed text', async () => {
    await read();
    text = 'better reading';
    await read();
    expect([written, removed, stored.length]).toEqual([2, 1, 1]);
  });
});
