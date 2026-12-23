/** A scanner puts many pages into one TIFF: each is read, keeps its number, and what was not read is said. */
import { beforeEach, describe, expect, mock, test } from 'bun:test';

let total = 3;
let asked: number[] = [];
let stored: { pageCount?: number; pages: any[]; status?: string } = { pages: [] };

mock.module('../../utils/fetch.js', () => ({
  safeFetch: async (_url: string, init: { body: FormData }) => {
    const number = Number(init.body.get('picture_page'));
    asked.push(number);
    const text = `Page ${number} of an invented lease about the shop in lane ${number}`;
    const page = { pageNumber: number, text, tables: [], pageClass: 'scan', confidence: 0.95, width: 800, height: 1100, rotation: 0, words: [], fileReading: { text: '', tables: [], words: [] }, pictureReading: { text, tables: [], words: [] }, notCompared: 'no_text' };
    return Response.json({ pages: [page], totalPages: total });
  },
}));
mock.module('../../utils/artifact.js', () => ({ createAndAnchorArtifact: async () => {} }));
mock.module('../../lib/db.js', () => ({
  default: {
    evidenceFile: { update: async ({ data }: any) => void (stored = { ...stored, ...(data.pageCount !== undefined && { pageCount: data.pageCount }), ...(data.processingStatus && { status: data.processingStatus }) }) },
    evidencePage: { deleteMany: async () => {}, createMany: async ({ data }: any) => void (stored.pages = data) },
  },
}));

const { rawChunk } = await import('../index.js');
const read = () => rawChunk({ buffer: Buffer.from('II*'), fileName: 'scan.tif', mimeType: 'image/tiff', sourceId: 'ev-1' });

beforeEach(() => {
  asked = [];
  stored = { pages: [] };
});

describe('a scan of several pages', () => {
  test('is read page by page', async () => {
    total = 3;
    const chunks = await read();
    expect(asked.sort()).toEqual([1, 2, 3]);
    expect(chunks.map(({ text, metadata }) => [metadata.page, metadata.totalPages, metadata.mimeType, text.slice(0, 6)])).toEqual([
      [1, 3, 'image/tiff', 'Page 1'], [2, 3, 'image/tiff', 'Page 2'], [3, 3, 'image/tiff', 'Page 3'],
    ]);
    expect(stored).toMatchObject({ pageCount: 3, pages: [{ page: 1 }, { page: 2 }, { page: 3 }] });
    expect(stored.status).toBeUndefined();
  });

  test('says which pages it left out of a very long one', async () => {
    total = 102;
    await read();
    expect(asked).toHaveLength(100);
    expect(stored.pageCount).toBe(102);
    expect(stored.pages.filter((page) => page.textCheck?.notCompared === 'not_read').map((page) => page.page)).toEqual([101, 102]);
    expect(stored.status).toBe('NEEDS_REVIEW');
  });
});
