/** An export of a SENSITIVE case: asked for by one officer, approved by another, and only downloaded while the rights still hold. */
import { afterAll, beforeEach, describe, expect, it, mock } from 'bun:test';
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { secretsIn, unzip } from './helpers/archive.js';
import { fakeSession } from './helpers/http.js';
import { noStore, workingCopies } from './helpers/working-copies.js';

type Row = Record<string, any>;
const TEXT = 'Sunita Deshmukh was asked.';
const sha = (text: string) => createHash('sha256').update(text).digest('hex');

let classification = 'SENSITIVE';
let exportsMade: Row[] = [];
let assignments: Row[] = [];
let users: Row[] = [];
let audits: Row[] = [];
let isProtected = true;
let stored: Map<string, Buffer>;
let session = fakeSession({ id: 'asker', role: 'SUPERVISOR', policeStationId: 'ps-1' });

const matches = (row: Row, where: Row): boolean => Object.entries(where).every(([key, want]) => {
  if (want === undefined || key === 'OR') return true;
  if (want !== null && typeof want === 'object' && 'in' in want) return want.in.includes(row[key]);
  if (want !== null && typeof want === 'object' && 'not' in want) return row[key] !== want.not;
  return row[key] === want;
});
const find = (rows: Row[], where: Row) => rows.find((row) => matches(row, where)) ?? null;

mock.module('../src/lib/auth.js', () => ({ auth: { api: { getSession: async () => session } } }));
mock.module('../src/lib/db.js', () => ({
  default: {
    case: { findUnique: async () => ({ id: 'case-1', policeStationId: 'ps-1', classification }), findUniqueOrThrow: async () => ({ occurredAt: new Date() }) },
    fileTimeReading: { findMany: async () => [] }, mediaReading: { findMany: async () => [] }, collectionStatement: { findMany: async () => [] }, timeExplanation: { findMany: async () => [] },
    caseAssignment: { findFirst: async ({ where }: Row) => find(assignments, { userId: where.userId, revokedAt: null }) },
    breakGlassGrant: { findFirst: async () => null },
    user: {
      findUnique: async ({ where }: Row) => find(users, where), findUniqueOrThrow: async ({ where }: Row) => ({ ...find(users, where)!, policeStation: null }),
      findMany: async ({ where }: Row) => users.filter((user) => matches(user, where)),
    },
    personCase: { findMany: async () => (isProtected ? [{ id: 'l1', personId: 'p1', role: 'VICTIM', sensitivity: 'VICTIM_SEXUAL_OFFENCE', person: { fullName: 'Sunita Deshmukh', aliases: [], isMinor: false, caseLinks: [] } }] : []) },
    personNameReading: { findMany: async () => [] },
    ownership: { findMany: async () => [] },
    auditLog: { findMany: async () => [] },
    evidenceFile: { findMany: async ({ where }: Row) => [
      { id: 'ev-1', caseId: 'case-1', originalFileName: 'note.txt', detectedMimeType: 'text/plain', storageKey: 'ev-1', sizeBytes: 26n, sha256Hash: sha(TEXT), sha512Hash: 'x', scanStatus: 'CLEAN', processingStatus: 'COMPLETED', firStanding: 'NOT_FORM', processingError: null, uploadedAt: new Date(0), ledgerTxId: null, version: null },
    ].filter((file) => matches(file, where)) },
    caseExport: {
      create: async ({ data }: Row) => (exportsMade.push({ id: `exp-${exportsMade.length + 1}`, createdAt: new Date(), needsApproval: false, approvedById: null, approvedAt: null, closedById: null, closeReason: null, errorMessage: null, storageKey: null, redactionVersion: null, rulesHash: null, ledgerAnchorId: null, ...data }), exportsMade.at(-1)),
      findFirst: async ({ where }: Row) => find(exportsMade, where), findUniqueOrThrow: async ({ where }: Row) => find(exportsMade, where),
      findMany: async () => exportsMade,
      updateMany: async ({ where, data }: Row) => {
        const rows = exportsMade.filter((row) => matches(row, where));
        rows.forEach((row) => Object.assign(row, data));
        return { count: rows.length };
      },
    },
  },
}));
const record = async (event: Row) => void audits.push(event);
mock.module('../src/audit/audit.service.js', () => ({ audit: { record, recordRead: record }, logAuditAction: record }));
mock.module('../src/case-export/export-checks.service.js', () => ({ checksForExport: async () => ({ about: '', files: [] }) }));
mock.module('../src/provenance/provenance-view.service.js', () => ({ listFindings: async () => ({ total: 0, findings: [], failedChecks: [] }) }));
mock.module('../src/ledger/ledger-client.service.js', () => ({ anchorOnLedger: async () => null }));
mock.module('../src/evidence/copies/working-copy.js', () => workingCopies());
mock.module('../src/storage/object-store.js', () => ({
  ...noStore,
  uploadStream: async (key: string, body: Readable) => void stored.set(key, Buffer.concat(await Array.fromAsync(body as AsyncIterable<Buffer>))),
  downloadStream: async (key: string) => Readable.from([key === 'ev-1' ? Buffer.from(TEXT) : stored.get(key)!]),
  downloadAsBuffer: async () => Buffer.from(TEXT),
}));

const { serve } = await import('./helpers/http.js');
const { caseExportRouter } = await import('../src/routes/case-export.routes.js');
const { caseExportDownloadRouter } = await import('../src/routes/case-export-download.routes.js');
const server = serve([['/api/cases', caseExportRouter], ['/api/cases', caseExportDownloadRouter]]);
afterAll(() => server.close());

const as = (id: string, role = 'SUPERVISOR', policeStationId = 'ps-1') => (session = fakeSession({ id, role, policeStationId }));
async function call(method: string, path: string, body?: unknown) {
  const res = await fetch(`${server.url}/api/cases/case-1/${path}`, { method, ...(body ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}) });
  const bytes = Buffer.from(await res.arrayBuffer());
  return { status: res.status, bytes, body: (res.headers.get('content-type') ?? '').includes('json') ? JSON.parse(bytes.toString()) : null };
}
const REASON = { reason: 'Asked for by the court' };
async function ask() {
  as('asker');
  const made = await call('POST', 'export', REASON);
  expect(made.status).toBe(201);
  return made.body.data.id as string;
}
async function askAndApprove() {
  const id = await ask();
  as('second');
  expect((await call('POST', `export/${id}/approve`)).status).toBe(200);
  as('asker');
  return id;
}

beforeEach(() => {
  classification = 'SENSITIVE';
  isProtected = true;
  exportsMade = [];
  assignments = [];
  audits = [];
  stored = new Map();
  users = ['asker', 'second', 'third'].map((id) => ({ id, name: `Officer ${id}`, role: 'SUPERVISOR', policeStationId: 'ps-1', banned: false }));
});

describe('asking for an export of a sensitive case', () => {
  it('stores the request with its files and reason, and builds nothing', async () => {
    const id = await ask();
    expect(exportsMade).toMatchObject([{ id, status: 'AWAITING_APPROVAL', needsApproval: true, exportedById: 'asker', filters: { evidenceIds: ['ev-1'] }, reason: REASON.reason }]);
    expect(stored.size).toBe(0);
    expect((await call('GET', `export/${id}/download`)).status).toBe(404);
  });

  it('needs a reason', async () => {
    as('asker');
    expect((await call('POST', 'export', {})).status).toBe(400);
    expect(exportsMade).toEqual([]);
  });

  it('is not needed for a ROUTINE case, and treats an unknown class as sensitive', async () => {
    classification = 'ROUTINE';
    as('asker');
    expect((await call('POST', 'export', {})).body.data).toMatchObject({ status: 'COMPLETED', needsApproval: false });
    classification = undefined as never;
    expect((await call('POST', 'export', REASON)).body.data).toMatchObject({ status: 'AWAITING_APPROVAL' });
  });
});

describe('the approval', () => {
  it('cannot be given by the officer who asked', async () => {
    const id = await ask();
    expect((await call('POST', `export/${id}/approve`)).status).toBe(403);
    expect(exportsMade[0]).toMatchObject({ status: 'AWAITING_APPROVAL', approvedById: null });
    expect(audits).toContainEqual(expect.objectContaining({ outcome: 'DENIED', userId: 'asker', metadata: { step: 'approval' } }));
    expect(stored.size).toBe(0);
  });

  it('needs the right to approve on this case, and a fresh code', async () => {
    const id = await ask();
    for (const [who, role, station] of [['x', 'INSPECTOR', 'ps-1'], ['x', 'ANALYST', 'ps-1'], ['x', 'ADMIN', 'ps-1'], ['x', 'SUPERVISOR', 'ps-2']] as const) {
      as(who, role, station);
      expect([role, station, (await call('POST', `export/${id}/approve`)).status]).toEqual([role, station, 403]);
    }
    as('second');
    session.session.twoFactorVerifiedAt = new Date(Date.now() - 11 * 60_000) as never;
    expect((await call('POST', `export/${id}/approve`)).body.error).toBe('STEP_UP_REQUIRED');
    expect(stored.size).toBe(0);
  });

  it('builds a redacted package that names both officers', async () => {
    const id = await askAndApprove();
    const got = await call('GET', `export/${id}/download`);
    expect(got.status).toBe(200);
    const entries = await unzip(got.bytes);
    const manifest = JSON.parse(entries.get('manifest.json')!.toString());
    expect(manifest).toMatchObject({ requestedBy: { id: 'asker' }, approval: { approvedBy: { id: 'second' }, reason: REASON.reason } });
    for (const [name, content] of entries) expect([name, await secretsIn(content, ['Sunita', 'Deshmukh'])]).toEqual([name, []]);
  });

  it('counts once', async () => {
    const id = await askAndApprove();
    as('third');
    expect((await call('POST', `export/${id}/approve`)).status).toBe(409);
    expect(exportsMade[0]!['approvedById']).toBe('second');
  });

  it('counts once when two approve at the same moment', async () => {
    const id = await ask();
    as('second');
    const first = call('POST', `export/${id}/approve`);
    as('third');
    const answers = await Promise.all([first, call('POST', `export/${id}/approve`)]);
    expect(answers.map(({ status }) => status).sort()).toEqual([200, 409]);
  });

  it('can come from the station head when the supervisor asked, and is refused after a change of designation', async () => {
    const id = await ask();
    users.push({ id: 'head', name: 'Head', role: 'INSPECTOR', policeStationId: 'ps-1', banned: false });
    // The session was read before the change; the account has it already.
    as('head', 'STATION_HEAD');
    expect((await call('POST', `export/${id}/approve`)).status).toBe(403);
    expect(stored.size).toBe(0);
    users.at(-1)!['role'] = 'STATION_HEAD';
    expect((await call('POST', `export/${id}/approve`)).status).toBe(200);
    expect(exportsMade[0]!['approvedById']).toBe('head');
  });

  it('waits while nobody else can give it: the only supervisor gets no exception', async () => {
    const id = await ask();
    users = users.filter((user) => user['id'] === 'asker');
    expect((await call('POST', `export/${id}/approve`)).status).toBe(403);
    expect((await call('GET', 'exports')).body.data[0]).toMatchObject({ state: 'AWAITING_APPROVAL', mayApprove: false });
  });

  it('is not possible once the officer who asked has lost the right', async () => {
    const id = await ask();
    as('second');
    for (const change of [{ role: 'INSPECTOR' }, { banned: true }, { policeStationId: 'ps-2' }]) {
      const before = { ...users[0] };
      Object.assign(users[0]!, change);
      expect([change, (await call('POST', `export/${id}/approve`)).status]).toEqual([change, 409]);
      users[0] = before;
    }
    expect(stored.size).toBe(0);
  });
});

describe('the download after an approval', () => {
  it('is refused when the rights were withdrawn in the meantime', async () => {
    const id = await askAndApprove();
    for (const [role, station] of [['INSPECTOR', 'ps-1'], ['SUPERVISOR', 'ps-2']] as const) {
      as('asker', role, station);
      const got = await call('GET', `export/${id}/download`);
      expect([role, station, got.status, got.bytes.includes('PK')]).toEqual([role, station, 403, false]);
    }
  });

  it('is refused on a case that became RESTRICTED, until the officer is on it', async () => {
    const id = await askAndApprove();
    classification = 'RESTRICTED';
    expect((await call('GET', `export/${id}/download`)).status).toBe(403);
    assignments = [{ userId: 'asker', role: 'OWNER', revokedAt: null }];
    expect((await call('GET', `export/${id}/download`)).status).toBe(200);
    assignments[0]!['revokedAt'] = new Date();
    expect((await call('GET', `export/${id}/download`)).status).toBe(403);
  });

  it('is refused to an officer who may still read the case but no longer export it', async () => {
    const id = await askAndApprove();
    classification = 'RESTRICTED';
    assignments = [{ userId: 'asker', role: 'VIEWER', revokedAt: null }];
    expect((await call('GET', `export/${id}/download`)).status).toBe(403);
    assignments = [{ userId: 'asker', role: 'OWNER', revokedAt: null }];
    as('asker', 'INSPECTOR');
    expect((await call('GET', `export/${id}/download`)).status).toBe(403);
  });

  it('is only for the officer whose request was approved', async () => {
    const id = await askAndApprove();
    as('third');
    expect((await call('GET', `export/${id}/download`)).status).toBe(409);
    expect(audits.at(-1)).toMatchObject({ resourceId: id });
  });

  it('is refused once the approval is taken back or the request withdrawn', async () => {
    const refused = await askAndApprove();
    as('second');
    expect((await call('POST', `export/${refused}/refuse`, { reason: 'Approved by mistake' })).status).toBe(200);
    as('asker');
    expect((await call('GET', `export/${refused}/download`)).status).toBe(404);

    const withdrawn = await ask();
    as('second');
    expect((await call('POST', `export/${withdrawn}/withdraw`, { reason: 'Not needed any more' })).status).toBe(403);
    as('asker');
    expect((await call('POST', `export/${withdrawn}/refuse`, { reason: 'Not needed any more' })).status).toBe(403);
    expect((await call('POST', `export/${withdrawn}/withdraw`, { reason: 'Not needed any more' })).status).toBe(200);
    as('second');
    expect((await call('POST', `export/${withdrawn}/approve`)).status).toBe(409);
  });

  it('is refused when somebody else is protected since', async () => {
    const id = await askAndApprove();
    isProtected = false;
    expect((await call('GET', `export/${id}/download`)).status).toBe(409);
  });

  it('is refused for a ROUTINE package once the case is sensitive, and for one from before redaction', async () => {
    classification = 'ROUTINE';
    as('asker');
    const { id } = (await call('POST', 'export', {})).body.data;
    expect((await call('GET', `export/${id}/download`)).status).toBe(200);
    classification = 'SENSITIVE';
    expect((await call('GET', `export/${id}/download`)).status).toBe(409);
    classification = 'ROUTINE';
    exportsMade[0]!['redactionVersion'] = null;
    const old = await call('GET', `export/${id}/download`);
    expect([old.status, old.body.message]).toEqual([409, expect.stringContaining('holds the original files')]);
  });
});

describe('the list and the preview', () => {
  it('tell each officer what they can do', async () => {
    await ask();
    const flags = async () => (await call('GET', 'exports')).body.data.map(({ mayApprove, mayRefuse, mayWithdraw }: Row) => ({ mayApprove, mayRefuse, mayWithdraw }));
    expect(await flags()).toEqual([{ mayApprove: false, mayRefuse: false, mayWithdraw: true }]);
    as('second');
    expect(await flags()).toEqual([{ mayApprove: true, mayRefuse: true, mayWithdraw: false }]);
  });

  it('show redacted text only, store nothing, and are written down', async () => {
    const id = await ask();
    exportsMade[0]!['reason'] = 'Sunita Deshmukh asked for it';
    as('second');
    const shown = await call('POST', 'export/preview', { exportId: id });
    expect(shown.body.data.files).toMatchObject([{ id: 'ev-1', path: 'evidence/note.txt', leftOut: null, start: expect.stringContaining('[Protected person 1] was asked.') }]);
    const listed = await call('GET', 'exports');
    for (const answer of [shown, listed]) expect(await secretsIn(answer.bytes, ['Sunita', 'Deshmukh'])).toEqual([]);
    expect(stored.size).toBe(0);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(audits.filter((event) => event['action'] === 'READ')).toMatchObject([{ caseId: 'case-1', userId: 'second' }, { caseId: 'case-1', userId: 'second' }]);
  });

  it('are closed to officers who may not export', async () => {
    as('x', 'ANALYST');
    expect([(await call('GET', 'exports')).status, (await call('POST', 'export/preview', {})).status]).toEqual([403, 403]);
  });
});
