/** The table of a PDF from its reading to its import. Invented statement. */
import { beforeEach, describe, expect, it, mock } from 'bun:test';
import { createHash } from 'node:crypto';
import { importDatabase, newMemory, type ImportMemory } from '../../../test/helpers/import-memory.js';
import { noStore, workingCopies } from '../../../test/helpers/working-copies.js';

let memory: ImportMemory;
const store = new Map<string, Buffer>();
mock.module('../../lib/db.js', () => ({ default: importDatabase(() => memory) }));
mock.module('../../evidence/copies/working-copy.js', () => workingCopies());
mock.module('../../storage/object-store.js', () => ({ ...noStore, downloadAsBuffer: async (key: string) => store.get(key) }));
mock.module('../../utils/artifact.js', () => ({
  createAndAnchorArtifact: async (_id: string, kind: string, text: string) => {
    store.set(kind, Buffer.from(text));
    memory.artifacts.push({ kind, storageKey: kind, sha256: createHash('sha256').update(text).digest('hex') });
  },
}));
mock.module('../../entity-resolution/known-owners.service.js', () => ({ linkKnownOwners: async () => {} }));
mock.module('../../entity-resolution/suggest-matches.service.js', () => ({ suggestMatches: async () => {} }));

const { commitImport, previewImport } = await import('../import.service.js');
const { keepPdfTable, noTableNote } = await import('./kept-table.js');

const TABLE = {
  fileType: 'BANK_STATEMENT' as const, notes: ['Page 3 holds no text, so nothing was taken from it.'],
  rows: [
    { row: 1, page: 1, cells: ['Account No: 00012345678901'] }, { row: 2, page: 1, cells: ['Date', 'Narration', 'Debit', 'Credit', 'Balance'] },
    { row: 3, page: 1, cells: ['01/04/2024', 'Rent', '12,000.00', '', '88,000.00'] }, { row: 4, page: 2, cells: ['x', 'Diesel', '5', '', ''] }, { row: 5, page: 2, cells: ['25/04/2024', 'Scrap sold', '', '4,500.00', '92,500.00'] },
  ],
};
const holder = { holderAccount: { accountNumber: '00012345678901', ifsc: 'SBIN0009999', bankName: 'State Bank of India' } };

beforeEach(() => {
  memory = newMemory({ detectedMimeType: 'application/pdf', sourceType: 'BANK_STATEMENT' });
  store.clear();
});

describe('a statement that is a PDF', () => {
  it('is offered with its heading, and every row keeps its page', async () => {
    await keepPdfTable('ev', TABLE as never);
    expect(memory.file.foundTable).toBe('BANK_STATEMENT');
    expect((await previewImport('ev')).table).toMatchObject({ headingRow: 2, headingPage: 1, rowsAbove: 1, notes: TABLE.notes, details: { accountNumber: '00012345678901' } });
    const result = await commitImport('ev', undefined, null, 'u', undefined, holder);
    expect(memory.transactions.map((row) => [row.sourcePage, row.sourceRow, row.amount.toString()])).toEqual([[1, 3, '12000'], [2, 5, '4500']]);
    expect(result.errorRows).toMatchObject([{ page: 2, rowNumber: 4, errors: ['The date was not understood: x'] }]);
  });

  it('is not imported from a table that was changed since it was read', async () => {
    await keepPdfTable('ev', TABLE as never);
    store.set('TABLE_ROWS', Buffer.from(store.get('TABLE_ROWS')!.toString().replace('12,000.00', '1,000.00')));
    await expect(previewImport('ev')).rejects.toMatchObject({ statusCode: 422, message: expect.stringContaining('was changed') });
  });

  it('says why it has no rows to give: its pages are pictures, or it holds no table', async () => {
    const file = { id: 'ev', detectedMimeType: 'application/pdf', processingStatus: 'COMPLETED', sourceType: 'BANK_STATEMENT', suggestedSourceType: null, foundTable: null };
    memory.pages = [{ textCheck: { notCompared: 'no_text' } }];
    expect(await noTableNote(file)).toContain('are pictures');
    await expect(previewImport('ev')).rejects.toMatchObject({ statusCode: 422, message: expect.stringContaining('are pictures') });
    memory.pages.push({ textCheck: { notCompared: null } });
    expect(await noTableNote(file)).toContain('No table with days and amounts');
    for (const other of [{ sourceType: 'FIR' }, { processingStatus: 'PROCESSING' }, { foundTable: 'BANK_STATEMENT' }, { detectedMimeType: 'text/plain' }]) expect(await noTableNote({ ...file, ...other })).toBeNull();
  });
});
