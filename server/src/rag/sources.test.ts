import { describe, it, expect, mock } from 'bun:test';

const chunkQueries: any[] = [];
let mimeType = 'application/pdf';
mock.module('../lib/db.js', () => ({
  default: {
    caseNarrativeEmbedding: {
      findMany: async (args: any) => {
        chunkQueries.push(args);
        return [{ id: 'chunk-a', textSnippet: 'Phone 9800012345.', page: 1, evidenceFileId: 'file-1' }];
      },
    },
    evidenceFile: { findMany: async () => [{ id: 'file-1', originalFileName: 'statement.txt', detectedMimeType: mimeType, processingStatus: 'COMPLETED', sourceType: null, firStanding: 'SAID_NOT_FIR' }] },
  },
}));

const { citedLabels, describeSources } = await import('./sources.js');

describe('answer sources', () => {
  it('lists only the passages the answer cites', () => {
    const offered = { C1: 'chunk-a', C2: 'chunk-b', C3: 'chunk-c' };
    expect(citedLabels('The number is 9800012345 [C1, C3].', offered)).toEqual({ C1: 'chunk-a', C3: 'chunk-c' });
  });

  it('ignores a label the model made up', () => {
    expect(citedLabels('He left by train [C9].', { C1: 'chunk-a' })).toEqual({});
  });

  it('names the file, and looks only inside the case asked about', async () => {
    const sources = await describeSources('case-1', { C1: 'chunk-a', C2: 'from-another-case' });

    expect(chunkQueries[0].where.caseId).toBe('case-1');
    expect(sources).toEqual([
      { label: 'C1', chunkId: 'chunk-a', evidenceFileId: 'file-1', fileName: 'statement.txt', page: 1, fir: null, text: 'Phone 9800012345.' },
    ]);
  });

  it('gives no page for a file whose pages the reader does not know', async () => {
    mimeType = 'text/plain';
    const [source] = await describeSources('case-1', { C1: 'chunk-a' });
    expect(source!.page).toBeNull();
  });
});
