/** "Is this an FIR?" goes with the upload: one transaction with the file, and a refusal before anything is stored. */
import { afterAll, beforeEach, expect, mock, test } from 'bun:test';
import type { Readable } from 'node:stream';
import express from 'express';
import { noCopies, noStore } from './helpers/working-copies.js';

type Row = Record<string, any>;
let files: Row[] = [];
let answers: Row[] = [];
let puts = 0;
let broken = false;
const audited: Row[] = [];
const tx: Row = {
  $queryRaw: async () => [],
  evidenceFile: {
    findUnique: async ({ where }: Row) => files.find((file) => file['id'] === where.id || file['sha256Hash'] === where.caseId_sha256Hash?.sha256Hash) ?? null,
    findUniqueOrThrow: async ({ where }: Row) => files.find((file) => file['id'] === where.id)!,
    findFirst: async () => null,
    create: async ({ data }: Row) => (files.push(data), data),
    update: async ({ where, data }: Row) => Object.assign(files.find((file) => file['id'] === where.id)!, data),
  },
  outboxEvent: { create: async () => {} },
  storedCopy: noCopies,
  firAnswer: { count: async () => answers.length, findFirst: async () => answers.at(-1) ?? null, create: async ({ data }: Row) => { if (broken) throw new Error('the database went away'); answers.push(data); } },
  caseFirChoice: { findFirst: async () => null, createMany: async () => {} },
};
/** What was written in a transaction that failed is gone. */
const $transaction = async (work: (tx: Row) => Promise<unknown>) => {
  const before = [[...files], [...answers]] as const;
  try { return await work(tx); } catch (error) { [files, answers] = [[...before[0]], [...before[1]]]; throw error; }
};
mock.module('../src/lib/db.js', () => ({ default: { $transaction, case: { findUnique: async () => ({ id: 'case-1' }) }, storedCopy: noCopies } }));
mock.module('../src/audit/audit.service.js', () => ({ audit: { record: async (event: Row) => void audited.push(event) }, logAuditAction: async () => {} }));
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

const send = async (says: string | undefined, query = '') => {
  const form = new FormData();
  if (says) form.append('firAnswer', says);
  form.append('file', new Blob(['%PDF-1.7 memo'], { type: 'application/pdf' }), 'memo.pdf');
  const { port } = server.address() as { port: number };
  const response = await fetch(`http://127.0.0.1:${port}/case-1${query}`, { method: 'POST', body: form });
  return { status: response.status, body: (await response.json()) as Row };
};
beforeEach(() => { files = []; answers = []; puts = 0; broken = false; audited.length = 0; });

test('the answer is stored with its file, and both or neither', async () => {
  expect((await send('NOT_FIR')).status).toBe(202);
  expect(answers).toMatchObject([{ caseId: 'case-1', evidenceFileId: files[0]!['id'], number: 1, answer: 'NOT_FIR', atUpload: true, answeredById: 'asha' }]);
  expect(audited).toMatchObject([{ userId: 'asha', resourceId: files[0]!['id'], metadata: { answer: 'NOT_FIR', atUpload: true } }]);

  [files, answers] = [[], []];
  audited.length = 0;
  broken = true;
  expect((await send('NOT_FIR')).status).toBe(400);
  expect([files, answers, audited]).toEqual([[], [], []]);
});

test('without an answer the file is taken all the same, and nothing is made up', async () => {
  expect((await send(undefined)).status).toBe(202);
  expect([files.length, answers]).toEqual([1, []]);
  expect(files[0]!['firStanding'] ?? null).toBeNull();
});

test.each([['MAYBE', '', 'THIS_CASE'], ['NOT_FIR', '?sourceType=FIR', 'not an FIR']])('is refused before the file is stored: %p with %p', async (says, query, words) => {
  const { status, body } = await send(says, query);
  expect([status, puts, files]).toEqual([400, 0, []]);
  expect(body['message']).toContain(words);
});
