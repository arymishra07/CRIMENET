/** What an uploader states about the collection is stored with the file it was sent with, or the file is refused. */
import { afterAll, beforeEach, expect, mock, test } from 'bun:test';
import type { Readable } from 'node:stream';
import express from 'express';
import { noCopies, noStore, workingCopies } from './helpers/working-copies.js';

type Row = Record<string, any>;
let statements: Row[] = [];
let choices: Row[] = [];
let files: Row[] = [];
let puts = 0;
const tx: Row = {
  evidenceFile: {
    findUnique: async ({ where }: Row) => files.find((file) => file.sha256Hash === where.caseId_sha256Hash.sha256Hash) ?? null,
    findFirst: async () => files.find((file) => file.sourceType === 'FIR') ?? null,
    create: async ({ data }: Row) => (files.push(data), data),
    update: async ({ where, data }: Row) => Object.assign(files.find((file) => file.id === where.id)!, data),
  },
  outboxEvent: { create: async () => {} },
  storedCopy: noCopies,
  collectionStatement: { create: async ({ data }: Row) => void statements.push(data) },
  caseFirChoice: { findFirst: async () => choices[0] ?? null, createMany: async ({ data }: Row) => void choices.push(...data) },
};
mock.module('../src/lib/db.js', () => ({ default: { $transaction: async (work: any) => work(tx), case: { findUnique: async () => ({ id: 'case-1' }) }, storedCopy: noCopies } }));
mock.module('../src/evidence/copies/working-copy.js', () => workingCopies());
mock.module('../src/storage/object-store.js', () => ({
  ...noStore,
  uploadStream: async (_key: string, body: Readable) => { puts++; for await (const _ of body) void _; },
  downloadAsBuffer: async () => Buffer.alloc(0), downloadStream: async () => {},
}));
const { uploadEvidenceCases } = await import('../src/controllers/evidence.controller.js');
const app = express();
app.post('/:caseId', (req, res, next) => {
  Object.assign(req, { session: { user: { id: 'asha', role: 'INSPECTOR' } } });
  uploadEvidenceCases(req, res).catch(next);
});
app.use((error: Row, _req: unknown, res: Row, _next: unknown) => res['status'](error['statusCode'] ?? 500).json({ message: error['message'] }));
const server = app.listen(0, '127.0.0.1');
afterAll(() => void server.close());

const send = async (parts: Array<[collection: unknown, text: string]>, query = '') => {
  const form = new FormData();
  for (const [collection, text] of parts) {
    if (collection !== undefined) form.append('collection', typeof collection === 'string' ? collection : JSON.stringify(collection));
    form.append('file', new Blob([text], { type: 'text/plain' }), `${text}.txt`);
  }
  const { port } = server.address() as { port: number };
  const response = await fetch(`http://127.0.0.1:${port}/case-1${query}`, { method: 'POST', body: form });
  return { status: response.status, body: (await response.json()) as Row };
};
beforeEach(() => { statements = []; choices = []; files = []; puts = 0; });

test('is stored with its own file and with no other', async () => {
  const { status } = await send([[{ collectedAt: '2026-12-20T14:30:00+05:30', collectedBy: ' HC Meena ', source: '' }, 'one'], [undefined, 'two']]);
  expect(status).toBe(202);
  expect(files).toHaveLength(2);
  expect(statements).toEqual([{
    evidenceFileId: files.find((file) => file.originalFileName === 'one.txt')!.id, caseId: 'case-1', statedById: 'asha',
    collectedAt: new Date('2026-12-20T09:00:00Z'), enteredAs: '2026-12-20T14:30:00+05:30', collectedBy: 'HC Meena', source: null,
  }]);
});

test('is added also when the same file is already on record', async () => {
  await send([[undefined, 'one']]);
  await send([[{ source: 'phone of the informant' }, 'one']]);
  expect([files.length, statements.length]).toEqual([1, 1]);
});

test.each([
  [{ collectedAt: '2026-12-20T14:30:00' }, 'offset'],
  [{ collectedAt: '2999-01-01T00:00:00+05:30' }, 'future'],
  [{ source: '  ' }, 'Say when'],
  ['no json', 'Upload failed'],
])('refuses the file before storing it when the statement is not valid: %p', async (collection, says) => {
  const { status, body } = await send([[collection, 'one']]);
  expect([status, puts, files, statements]).toEqual([400, 0, [], []]);
  expect(body['message']).toContain(says);
});

test('the first file added as an FIR is noted as the FIR of the case, a second one changes nothing', async () => {
  await send([[undefined, 'one']], '?sourceType=FIR');
  await send([[undefined, 'two']], '?sourceType=FIR');
  expect(files).toHaveLength(2);
  expect(choices).toEqual([{ caseId: 'case-1', number: 1, evidenceFileId: files[0]!.id }]);
});

test('says that files beyond the twentieth were not taken', async () => {
  const { status, body } = await send(Array.from({ length: 22 }, (_, i): [undefined, string] => [undefined, `file${i}`]));
  expect([status, files.length]).toEqual([202, 20]);
  expect(body['data'].errors).toEqual([{ fileName: '', error: 'Only the first 20 files were taken. Send the others in another upload.' }]);
});
