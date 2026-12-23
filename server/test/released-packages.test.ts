/** A package released to one public prosecutor: by name, for a time, unchanged, and gone when it is withdrawn. */
import { afterAll, beforeEach, describe, expect, it, mock } from 'bun:test';
import { createHash } from 'node:crypto';
import { fakeSession } from './helpers/http.js';
import { noStore } from './helpers/working-copies.js';

type Row = Record<string, any>;
const DAY = 86_400_000;
const NOBODY_PROTECTED = createHash('sha256').update('[0]').digest('hex');
let session = fakeSession({ id: 'head', role: 'STATION_HEAD', policeStationId: 'ps-1' });
let releases: Row[] = [];
let exportsMade: Row[] = [];
let users: Row[] = [];
let audits: Row[] = [];
let classification = 'SENSITIVE';
let bytes = Buffer.from('the package');

const matches = (row: Row, where: Row): boolean => Object.entries(where).every(([key, want]) => {
  if (want === undefined) return true;
  if (want !== null && typeof want === 'object' && !(want instanceof Date)) {
    if ('in' in want) return want.in.includes(row[key]);
    if ('not' in want) return row[key] !== want.not;
    if ('gt' in want) return row[key] > want.gt;
  }
  return row[key] === want;
});
const withExport = (row?: Row) => row && { ...row, export: { ...exportsMade.find(({ id }) => id === row.exportId)!, case: { firNumber: '12', firYear: 2026 } } };
const db: Row = {
  case: { findUnique: async ({ where }: Row) => ({ id: where.id, policeStationId: 'ps-1', classification }) },
  caseAssignment: { findFirst: async () => null }, breakGlassGrant: { findFirst: async () => null },
  personCase: { findMany: async () => [] },
  caseExport: { findFirst: async ({ where }: Row) => exportsMade.find((row) => matches(row, where)) ?? null },
  user: {
    findUnique: async ({ where }: Row) => users.find((row) => matches(row, where)) ?? null, findFirst: async ({ where }: Row) => users.find((row) => matches(row, where)) ?? null,
    findMany: async ({ where }: Row) => users.filter((row) => matches(row, where)),
  },
  packageRelease: {
    create: async ({ data }: Row) => (releases.push({ id: `rel-${releases.length + 1}`, withdrawnAt: null, withdrawnById: null, withdrawnReason: null, ...data }), releases.at(-1)),
    findFirst: async ({ where }: Row) => withExport(releases.find((row) => matches(row, where))) ?? null,
    findMany: async ({ where }: Row) => releases.filter((row) => matches(row, where)).map(withExport),
    updateMany: async ({ where, data }: Row) => { const found = releases.filter((row) => matches(row, where)); found.forEach((row) => Object.assign(row, data)); return { count: found.length }; },
  },
};
db['$transaction'] = async (work: any) => work(db);
mock.module('../src/lib/db.js', () => ({ default: db }));
mock.module('../src/lib/auth.js', () => ({ auth: { api: { getSession: async () => session } } }));
const record = async (event: Row) => void audits.push(event);
mock.module('../src/audit/audit.service.js', () => ({ audit: { record, recordRead: record }, logAuditAction: record }));
mock.module('../src/storage/object-store.js', () => ({ ...noStore, downloadAsBuffer: async () => bytes, downloadStream: async () => {}, uploadStream: async () => {} }));

const { serve } = await import('./helpers/http.js');
const { caseReleaseRouter, releasedPackageRouter } = await import('../src/routes/release.routes.js');
const server = serve([['/api/cases', caseReleaseRouter], ['/api/released-packages', releasedPackageRouter]]);
afterAll(() => server.close());

const as = (id: string, role: string, policeStationId = 'ps-1') => (session = fakeSession({ id, role, policeStationId }));
const prosecutor = (id = 'pp-1') => as(id, 'PROSECUTOR');
async function call(method: string, path: string, body?: object) {
  const res = await fetch(`${server.url}/api${path}`, { method, ...(body ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}) });
  const text = await res.text();
  return { status: res.status, text, headers: res.headers, body: text.startsWith('{') ? JSON.parse(text) : null };
}
const until = (days = 7) => new Date(Date.now() + days * DAY).toISOString();
const release = (body: object = {}) => call('POST', '/cases/case-1/export/exp-1/releases', { prosecutorId: 'pp-1', until: until(), reason: 'For the charge sheet hearing', ...body });
const download = (id = 'rel-1') => call('GET', `/released-packages/${id}/download`);
const steps = () => audits.filter((entry) => entry['resourceType'] === 'PackageRelease').map(({ userId, outcome, metadata }) => [userId, metadata.step, outcome]);

beforeEach(() => {
  as('head', 'STATION_HEAD');
  classification = 'SENSITIVE';
  bytes = Buffer.from('the package');
  releases = [];
  audits = [];
  exportsMade = [{ id: 'exp-1', caseId: 'case-1', status: 'COMPLETED', storageKey: 'k', needsApproval: true, approvedById: 'head', exportedById: 'sup', redactionVersion: '1', rulesHash: NOBODY_PROTECTED }];
  users = [
    { id: 'head', name: 'Head', role: 'STATION_HEAD', banned: false }, { id: 'sup', name: 'Supervisor', role: 'SUPERVISOR', banned: false },
    { id: 'pp-1', name: 'Prosecutor One', role: 'PROSECUTOR', banned: false }, { id: 'pp-2', name: 'Prosecutor Two', role: 'PROSECUTOR', banned: false },
    { id: 'pp-3', name: 'Prosecutor Gone', role: 'PROSECUTOR', banned: true }, { id: 'insp', name: 'Inspector', role: 'INSPECTOR', banned: false },
  ];
});

describe('releasing a package', () => {
  it('names a prosecutor, an end and a reason, and keeps the fingerprint of the package', async () => {
    expect((await release()).status).toBe(201);
    expect(releases).toMatchObject([{ exportId: 'exp-1', releasedToId: 'pp-1', releasedById: 'head', packageSha256: createHash('sha256').update('the package').digest('hex') }]);
    expect(steps()).toEqual([['head', 'release', 'SUCCESS']]);
    for (const wrong of [{ reason: 'short' }, { until: until(-1) }, { until: until(91) }, { until: 'tomorrow' }, { prosecutorId: '' }]) expect([wrong, (await release(wrong)).status]).toEqual([wrong, 400]);
    expect(releases).toHaveLength(1);
  });

  it('is only to an active prosecutor', async () => {
    for (const prosecutorId of ['pp-3', 'insp', 'nobody']) expect([prosecutorId, (await release({ prosecutorId })).status]).toEqual([prosecutorId, 400]);
    expect(releases).toEqual([]);
  });

  it('is only of a package that may be handed out: finished, approved, redacted by the rules of today', async () => {
    for (const change of [{ status: 'AWAITING_APPROVAL' }, { status: 'WITHDRAWN' }, { approvedById: null }, { redactionVersion: null }, { rulesHash: 'older' }]) {
      const before = { ...exportsMade[0]! };
      Object.assign(exportsMade[0]!, change);
      expect([change, (await release()).status]).toEqual([change, 409]);
      exportsMade[0] = before;
    }
    expect((await call('POST', '/cases/case-2/export/exp-1/releases', { prosecutorId: 'pp-1', until: until(), reason: 'For the charge sheet hearing' })).status).toBe(404);
    expect(releases).toEqual([]);
  });

  it('is only for those who lead the station, with a fresh code, as their designation stands now', async () => {
    for (const [role, station] of [['INSPECTOR', 'ps-1'], ['ANALYST', 'ps-1'], ['CYBER_SECURITY_HEAD', 'ps-1'], ['PROSECUTOR', 'ps-1'], ['ADMIN', 'ps-1'], ['STATION_HEAD', 'ps-2']] as const) {
      as('head', role, station);
      expect([role, (await release()).status, (await call('GET', '/cases/case-1/releases')).status]).toEqual([role, 403, 403]);
    }
    as('head', 'STATION_HEAD');
    users[0]!['role'] = 'INSPECTOR';
    expect((await release()).status).toBe(403);
    users[0]!['role'] = 'STATION_HEAD';
    session.session.twoFactorVerifiedAt = new Date(Date.now() - 11 * 60_000) as never;
    expect((await release()).body.error).toBe('STEP_UP_REQUIRED');
    expect(releases).toEqual([]);
  });
});

describe('the prosecutor', () => {
  beforeEach(async () => { await release(); audits = []; prosecutor(); });

  it('sees what is released to them, and opens it with an entry in the audit log each time', async () => {
    expect((await call('GET', '/released-packages')).body.data).toEqual([{
      id: 'rel-1', caseNumber: '12/2026', releasedBy: 'Head', releasedAt: expect.any(String), until: releases[0]!['expiresAt'].toISOString(), reason: 'For the charge sheet hearing',
      sha256: releases[0]!['packageSha256'], canOpen: true,
    }]);
    const got = await download();
    expect([got.status, got.text, got.headers.get('cache-control'), got.headers.get('x-package-sha256')]).toEqual([200, 'the package', 'no-store', releases[0]!['packageSha256']]);
    await download();
    expect(steps()).toEqual([['pp-1', 'opened by the prosecutor', 'SUCCESS'], ['pp-1', 'opened by the prosecutor', 'SUCCESS']]);
  });

  it('gets the same answer for a release to somebody else and for a guessed one', async () => {
    prosecutor('pp-2');
    expect((await call('GET', '/released-packages')).body.data).toEqual([]);
    const [other, guessed] = [await download('rel-1'), await download('rel-7')];
    expect([other.status, guessed.status]).toEqual([404, 404]);
    expect(other.body.message).toBe(guessed.body.message);
  });

  it('gets nothing after the time is over', async () => {
    releases[0]!['expiresAt'] = new Date(Date.now() - 1);
    expect((await call('GET', '/released-packages')).body.data).toEqual([]);
    expect((await download()).status).toBe(409);
    expect(steps()).toEqual([['pp-1', 'opened by the prosecutor', 'DENIED']]);
  });

  it('gets nothing after it was withdrawn, which is done once', async () => {
    as('sup', 'SUPERVISOR');
    const withdraw = () => call('POST', '/cases/case-1/releases/rel-1/withdraw', { reason: 'Released to the wrong office' });
    expect((await Promise.all([withdraw(), withdraw()])).map(({ status }) => status).sort()).toEqual([200, 409]);
    expect((await call('GET', '/cases/case-1/releases')).body.data.releases).toMatchObject([{ open: false, withdrawnBy: 'Supervisor' }]);
    prosecutor();
    expect((await call('GET', '/released-packages')).body.data).toEqual([]);
    expect((await download()).status).toBe(409);
  });

  it('gets nothing when the export was closed, the protected people changed, or the stored bytes are others', async () => {
    for (const change of [{ status: 'WITHDRAWN' }, { rulesHash: 'older' }]) {
      const before = { ...exportsMade[0]! };
      Object.assign(exportsMade[0]!, change);
      expect((await call('GET', '/released-packages')).body.data).toMatchObject([{ canOpen: false }]);
      expect((await download()).status).toBe(409);
      exportsMade[0] = before;
    }
    bytes = Buffer.from('another package');
    const got = await download();
    expect([got.status, got.text.includes('another package')]).toEqual([409, false]);
    expect(steps().at(-1)).toEqual(['pp-1', 'opened by the prosecutor', 'ERROR']);
  });

  it('needs to be signed in and to have given a fresh code', async () => {
    session.session.twoFactorVerifiedAt = new Date(Date.now() - 11 * 60_000) as never;
    expect((await download()).status).toBe(403);
    session = null as never;
    expect((await download()).status).toBe(401);
    expect(steps()).toEqual([]);
  });

  it('is nobody else, and has no way to the case', async () => {
    for (const role of ['STATION_HEAD', 'SUPERVISOR', 'INSPECTOR', 'ADMIN', 'UPLOADER']) {
      as('pp-1', role);
      expect([role, (await download()).status]).toEqual([role, 403]);
    }
    prosecutor();
    expect((await call('GET', '/cases/case-1/releases')).status).toBe(403);
  });
});
