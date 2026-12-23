/** An account that may only hand files in: it gives a file, gets a receipt, and learns nothing else about the case. */
import { afterAll, beforeEach, describe, expect, it, mock } from 'bun:test';
import type { Readable } from 'node:stream';
import { fakeSession } from './helpers/http.js';
import { noCopies, noStore } from './helpers/working-copies.js';

type Row = Record<string, any>;
let session = fakeSession({ id: 'asha', role: 'UPLOADER', policeStationId: 'ps-1' });
let assignments: Row[] = [];
let files: Row[] = [];
let receipts: Row[] = [];
let puts = 0;
const CASES = [{ id: 'case-1', firNumber: '12', firYear: 2026 }, { id: 'case-2', firNumber: '13', firYear: 2026 }];
const open = (row: Row, where: Row) => row.revokedAt === null && row.userId === where.userId && (where.role?.not === undefined || row.role !== where.role.not) && (where.caseId === undefined || row.caseId === where.caseId);
const shown = (row: Row) => ({ ...row, evidenceFile: { ...files.find((file) => file.id === row.evidenceFileId)!, case: CASES.find(({ id }) => id === row.caseId) } });
const db: Row = {
  case: {
    findUnique: async ({ where }: Row) => { const found = CASES.find(({ id }) => id === where.id); return found ? { ...found, policeStationId: 'ps-1', classification: 'ROUTINE' } : null; },
    findMany: async ({ where }: Row) => CASES.filter(({ id }) => assignments.some((row) => row.caseId === id && open(row, where.assignments.some))),
  },
  caseAssignment: { findFirst: async ({ where }: Row) => assignments.find((row) => open(row, where)) ?? null },
  breakGlassGrant: { findFirst: async () => null },
  evidenceFile: {
    findUnique: async ({ where }: Row) => files.find((file) => file.id === where.id || (where.caseId_sha256Hash && file.sha256Hash === where.caseId_sha256Hash.sha256Hash)) ?? null,
    create: async ({ data }: Row) => (files.push(data), data),
  },
  outboxEvent: { create: async () => {} },
  storedCopy: noCopies,
  uploadReceipt: {
    create: async ({ data }: Row) => (receipts.push({ id: `r-${receipts.length + 1}`, receivedAt: new Date(), ...data }), receipts.at(-1)),
    findUniqueOrThrow: async ({ where }: Row) => shown(receipts.find(({ id }) => id === where.id)!),
    findMany: async ({ where }: Row) => receipts.filter((row) => row.uploadedById === where.uploadedById).map(shown),
  },
};
db['$transaction'] = async (work: any) => work(db);
mock.module('../src/lib/db.js', () => ({ default: db }));
mock.module('../src/lib/auth.js', () => ({ auth: { api: { getSession: async () => session } } }));
mock.module('../src/audit/audit.service.js', () => ({ audit: { record: async () => {}, recordRead: async () => {} }, logAuditAction: async () => {} }));
mock.module('../src/storage/object-store.js', () => ({
  ...noStore,
  uploadStream: async (_key: string, body: Readable) => { puts++; for await (const _ of body) void _; },
  downloadAsBuffer: async () => Buffer.alloc(0), downloadStream: async () => {},
}));

const { serve } = await import('./helpers/http.js');
const { evidenceRouter } = await import('../src/routes/evidence.routes.js');
const { uploadsRouter } = await import('../src/routes/uploads.routes.js');
const { mediaRouter } = await import('../src/routes/media.routes.js');
const { fileTimesRouter } = await import('../src/routes/file-times.routes.js');
const { evidenceChecksRouter } = await import('../src/routes/evidence-checks.routes.js');
const server = serve([['/api/evidence', evidenceRouter], ['/api/evidence', mediaRouter], ['/api/evidence', fileTimesRouter], ['/api/evidence', evidenceChecksRouter], ['/api/uploads', uploadsRouter]]);
afterAll(() => server.close());

async function hand(caseId: string, fields: Record<string, string> = {}, query = '', text = 'one') {
  const form = new FormData();
  for (const [name, value] of Object.entries(fields)) form.append(name, value);
  form.append('file', new Blob([text], { type: 'text/plain' }), `${text}.txt`);
  const res = await fetch(`${server.url}/api/evidence/cases/${caseId}${query}`, { method: 'POST', body: form });
  return { status: res.status, body: (await res.json()) as Row };
}
const get = async (path: string) => { const res = await fetch(`${server.url}${path}`); return { status: res.status, body: (await res.json()) as Row }; };
const as = (id: string, role: string) => (session = fakeSession({ id, role, policeStationId: 'ps-1' }));

beforeEach(() => {
  as('asha', 'UPLOADER');
  assignments = [{ caseId: 'case-1', userId: 'asha', role: 'UPLOAD_ONLY', revokedAt: null }, { caseId: 'case-1', userId: 'expert', role: 'CO_INVESTIGATOR', revokedAt: null }];
  files = [];
  receipts = [];
  puts = 0;
});

describe('handing a file in', () => {
  it('is answered with a receipt and nothing about the case', async () => {
    const { status, body } = await hand('case-1');
    expect(status).toBe(202);
    expect(body.data).toEqual({ results: [], receipts: [{
      fileName: 'one.txt', caseNumber: '12/2026', receivedAt: expect.any(String), sizeBytes: 3, scanState: expect.any(String),
      sha256: new Bun.CryptoHasher('sha256').update('one').digest('hex'),
    }] });
    expect(JSON.stringify(body)).not.toContain(files[0]!.id);
  });

  it('looks the same when the case has the file already', async () => {
    await hand('case-1');
    receipts = [];
    const { status, body } = await hand('case-1');
    expect([status, files.length, body.data.receipts.length, Object.keys(body.data.receipts[0]).sort().join()]).toEqual([202, 1, 1, 'caseNumber,fileName,receivedAt,scanState,sha256,sizeBytes']);
  });

  it('gives no word on the file but whether it is an FIR: the rest is for an officer of the case', async () => {
    for (const [fields, query] of [[{}, '?sourceType=FIR'], [{ sourceType: 'FIR' }, ''], [{ newVersionOf: 'ev-9' }, ''], [{ collection: '{"source":"phone"}' }, '']] as const) {
      const { status, body } = await hand('case-1', fields, query);
      expect([status, puts]).toEqual([400, 0]);
      expect(body['message']).toContain('say whether it is an FIR, and nothing else');
    }
  });

  it('is refused for another case in the same words as for one that does not exist', async () => {
    const [other, unknown] = [await hand('case-2'), await hand('no-such-case')];
    expect([other.status, unknown.status, puts]).toEqual([403, 403, 0]);
    expect(other.body['message']).toBe(unknown.body['message']);
    assignments[0]!.revokedAt = new Date();
    expect((await hand('case-1')).status).toBe(403);
  });

  it('is open to a forensic expert of the case, who gets the usual answer and may say nothing about the file either', async () => {
    as('expert', 'FORENSIC_EXPERT');
    const { status, body } = await hand('case-1');
    expect([status, body.data.results.length, body.data.receipts, receipts.length]).toEqual([202, 1, undefined, 0]);
    expect((await hand('case-1', { sourceType: 'FIR' })).status).toBe(400);
    as('expert', 'ANALYST');
    expect((await hand('case-1', {}, '', 'two')).status).toBe(403);
  });
});

describe('what is shown afterwards', () => {
  it('is the own receipts and the numbers of the own cases', async () => {
    await hand('case-1');
    receipts.push({ ...receipts[0]!, id: 'r-9', uploadedById: 'somebody' });
    expect((await get('/api/uploads/receipts')).body['data']).toHaveLength(1);
    expect((await get('/api/uploads/cases')).body['data']).toEqual([{ id: 'case-1', caseNumber: '12/2026' }]);
  });

  it('is never the file itself, by any way of reading it', async () => {
    await hand('case-1');
    const id = files[0]!.id;
    for (const path of ['', '/viewer-session', '/tile/1', '/download-working-copy', '/timeline', '/media', '/media/view', '/times', '/opinions']) {
      const { status, body } = await get(`/api/evidence/${id}${path}`);
      expect([path, status === 403 || status === 404, JSON.stringify(body).includes('one.txt')]).toEqual([path, true, false]);
    }
    expect((await get('/api/evidence/cases/case-1')).status).toBe(403);
  });

  it('is not for anybody else', async () => {
    for (const role of ['INSPECTOR', 'STATION_HEAD', 'ADMIN', 'PROSECUTOR', 'CYBER_SECURITY_HEAD']) {
      as('asha', role);
      expect([role, (await get('/api/uploads/receipts')).status, (await get('/api/uploads/cases')).status]).toEqual([role, 403, 403]);
    }
  });
});
