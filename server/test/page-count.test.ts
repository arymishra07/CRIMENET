/** What is stored when a file is read: the page count with its blank pages, and the line of a row. */
import { describe, expect, mock, test } from 'bun:test';

const updates: any[] = [];
let pagesStored: any[] = [];

mock.module('../src/env.js', () => ({
  env: { DOCUMENT_ANALYSIS_SERVICE_URL: 'http://127.0.0.1:9', INTERNAL_SERVICE_KEY: 'test-key' },
}));
mock.module('../src/lib/db.js', () => ({
  default: {
    evidenceFile: { update: async (args: any) => void updates.push(args) },
    evidencePage: {
      deleteMany: async () => void (pagesStored = []),
      createMany: async ({ data }: any) => void (pagesStored = data),
    },
  },
}));
mock.module('../src/utils/artifact.js', () => ({ createAndAnchorArtifact: async () => ({}) }));

const sheet = (pageNumber: number, text: string, rotation = 0) => ({
  pageNumber, text, tables: [], pageClass: text ? 'text' : 'scan', width: 612, height: 792, rotation, words: [],
});
const read = [sheet(1, 'Invoice R17 of an invented supplier'), sheet(2, ''), sheet(3, 'Delivery note'), sheet(4, 'INR 85,000', 90)];
let answer: unknown = { totalPages: 4, pages: read };
let status = 200;
globalThis.fetch = (async () => Response.json(answer, { status })) as unknown as typeof fetch;

const { rawChunk } = await import('../src/parsers/index.js');
const { recordsIn } = await import('./helpers/table-rows.js');
const { normaliseBankRows } = await import('../src/importers/bank.importer.js');
const { renderTile } = await import('../src/dlp/watermark.service.js');

const parse = () => rawChunk({ buffer: Buffer.from('%PDF-1.4'), fileName: 'invoice.pdf', mimeType: 'application/pdf', sourceId: 'ev-1' });

describe('reading a PDF', () => {
  test('stores the count before blank pages are left out, and keeps their numbers', async () => {
    const chunks = await parse();
    expect(updates).toContainEqual({ where: { id: 'ev-1' }, data: { pageCount: 4 } });
    expect(chunks.map((chunk) => chunk.metadata.page)).toEqual([1, 3, 4]);
    expect(pagesStored.map((page) => [page.page, page.rotation])).toEqual([[1, 0], [2, 0], [3, 0], [4, 90]]);
  });

  test('stores nothing when the count and the pages do not agree', async () => {
    updates.length = 0;
    for (const wrong of [{ totalPages: 3, pages: read }, { totalPages: 0, pages: [] }, { totalPages: 4, pages: [read[0], read[0], read[2], read[3]] }]) {
      answer = wrong;
      await expect(parse()).rejects.toThrow('page count');
    }
    expect(updates).toEqual([]);
  });
});

describe('drawing a page', () => {
  test('passes on the refusal of a page the file does not have', async () => {
    status = 404;
    answer = { detail: 'This file has 4 pages. There is no page 9.' };
    await expect(renderTile({ storageKey: 'k.pdf', page: 9, watermarkText: 'w' })).rejects.toMatchObject({
      statusCode: 404, message: 'This file has 4 pages. There is no page 9.',
    });
    status = 200;
  });
});

describe('a row of a table', () => {
  test('keeps the line it stands on, blank lines included', async () => {
    const csv = Buffer.from('Date,Narration,Withdrawal,Deposit\n01/12/2026,first,100,\n\n02/12/2026,second,,250\n');
    const mapping = { date: 'date', narration: 'narration', withdrawal: 'withdrawal', deposit: 'deposit' };
    const found: unknown[] = [];
    for await (const result of normaliseBankRows(recordsIn(csv), mapping, null)) {
      if ('row' in result) found.push(result.row.sourceRow);
    }
    expect(found).toEqual([2, 4]);
  });
});
