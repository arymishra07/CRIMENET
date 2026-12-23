/**
 * Who may reach the data of one case, over every kind of endpoint that hands it out.
 * Every invented account below asks for the same case; the answer has to follow the case stored with
 * the file, face, export, thread or job, not the one the caller names.
 */
import { afterAll, beforeEach, describe, expect, it, mock } from 'bun:test';
import { Readable } from 'node:stream';
import { fakeSession, serve } from './helpers/http.js';
import { noStore, workingCopies } from './helpers/working-copies.js';

const CASE = 'cmfixture0000000000000001';
const OTHER = 'cmfixture0000000000000002';
const DAY = 86_400_000;
type Row = Record<string, any>;
/** The fingerprint of the masking rules of a case where nobody is protected. */
const NOBODY_PROTECTED = new Bun.CryptoHasher('sha256').update('[0]').digest('hex');

let session = fakeSession({ id: 'nobody', role: 'INSPECTOR' });
let classification = 'ROUTINE';
/** What left the data stores for the request under test. */
const released: string[] = [];

const assigned = (userId: string, role: string, extra: Row = {}): Row =>
  ({ id: `a-${userId}`, caseId: CASE, userId, role, revokedAt: null, expiresAt: null, ...extra });
const assignments: Row[] = [
  assigned('owner', 'OWNER'),
  assigned('viewer', 'VIEWER'),
  assigned('revoked', 'OWNER', { revokedAt: new Date(Date.now() - DAY) }),
  assigned('expired', 'OWNER', { expiresAt: new Date(Date.now() - DAY) }),
  // May hand files in here, and read nothing back.
  assigned('hands-in', 'UPLOAD_ONLY'),
  // On a case, only not on this one.
  { ...assigned('elsewhere', 'OWNER'), caseId: OTHER },
];

const matches = (row: Row, where: Row = {}): boolean => Object.entries(where).every(([key, want]) => {
  if (key === 'OR') return want.some((part: Row) => matches(row, part));
  if (want === undefined) return true;
  if (want !== null && typeof want === 'object' && !(want instanceof Date)) {
    if ('in' in want) return want.in.includes(row[key]);
    if ('gt' in want) return row[key] !== null && row[key] > want.gt;
    if ('not' in want) return row[key] !== want.not;
    return true;
  }
  return row[key] === want;
});
const table = (rows: () => Row[]) => ({
  findUnique: async ({ where }: Row) => rows().find((row) => matches(row, where)) ?? null,
  findUniqueOrThrow: async ({ where }: Row) => rows().find((row) => matches(row, where))!,
  findFirst: async ({ where }: Row = {}) => rows().find((row) => matches(row, where)) ?? null,
  findMany: async ({ where }: Row = {}) => rows().filter((row) => matches(row, where)),
  count: async ({ where }: Row = {}) => rows().filter((row) => matches(row, where)).length,
  create: async ({ data }: Row) => ({ id: 'new', ...data }),
  update: async ({ where, data }: Row) => ({ ...rows().find((row) => matches(row, where)), ...data }),
  updateMany: async () => ({ count: 1 }),
  upsert: async ({ create }: Row) => create,
  aggregate: async () => ({ _min: {}, _max: {}, _sum: {}, _count: 0 }),
  groupBy: async () => [],
});
const tables: Record<string, ReturnType<typeof table>> = {
  case: table(() => [CASE, OTHER].map((id) => ({
    id, policeStationId: id === CASE ? 'ps-1' : 'ps-2', classification, firNumber: '1', firYear: 2026, offenseType: 'THEFT', status: 'OPEN',
    policeStation: { name: 'Invented station' }, assignments: [], createdAt: new Date(), occurredAt: new Date(), _count: {},
  }))),
  caseAssignment: table(() => assignments),
  evidenceFile: table(() => [{
    id: 'ev-1', caseId: CASE, originalFileName: 'invented.txt', detectedMimeType: 'text/plain', mimeType: 'text/plain', sizeBytes: 10n,
    storageKey: 'k', sha256Hash: new Bun.CryptoHasher('sha256').update('invented').digest('hex'), scanStatus: 'CLEAN', processingStatus: 'COMPLETED', uploadedAt: new Date(), uploadedById: 'owner', stageLogs: [], case: { classification, policeStation: null },
  }]),
  faceEmbedding: table(() => [{ id: 'face-1', evidenceFileId: 'ev-1', evidenceFile: { id: 'ev-1', caseId: CASE, storageKey: 'k', scanStatus: 'CLEAN', case: { classification, policeStation: null } }, boundingBox: [0, 0, 1, 1] }]),
  preliminaryInquiry: table(() => [{ id: 'pi-1', userId: 'owner', expiresAt: new Date(Date.now() + DAY), searchBudgetUsed: 1, createdAt: new Date() }]),
  caseExport: table(() => [{ id: 'exp-1', caseId: CASE, status: 'COMPLETED', storageKey: 'export-key', redactionVersion: '1', rulesHash: NOBODY_PROTECTED, exportedById: 'supervisor', createdAt: new Date() }]),
};
const empty = table(() => []);
tables['outboxEvent'] = { ...empty, create: async ({ data }: Row) => (released.push(`job: ${data['topic']}`), { id: 'job-1', ...data }) };
/** The questions about calls run in a transaction with a time limit of its own. */
const inTransaction = { ...tables, $executeRawUnsafe: async () => 0, $queryRawUnsafe: async () => [] };
mock.module('../src/lib/db.js', () => ({
  default: new Proxy({}, {
    get: (_target, name: string) =>
      name === 'then' ? undefined
        : name === '$transaction' ? async (work: any) => (typeof work === 'function' ? work(inTransaction) : Promise.all(work))
          : name.startsWith('$') ? async () => []
            : (tables[name] ?? empty),
  }),
}));
const record = async () => {};
mock.module('../src/audit/audit.service.js', () => ({ audit: { record, recordRead: record }, logAuditAction: record, getAuditLogs: async () => ({}) }));
mock.module('../src/lib/auth.js', () => ({ auth: { api: { getSession: async () => session } } }));
mock.module('../src/vector-search/narrative-vector.service.js', () => ({
  searchCaseNarrative: async (caseId: string) => (released.push(`vector search in ${caseId}`), []),
}));
mock.module('../src/case-export/case-export.service.js', () => ({
  createCaseExport: async (options: Row | string) => (released.push(`report for ${typeof options === 'string' ? options : options['caseId']}`), { id: 'exp-2' }),
}));
mock.module('../src/evidence/copies/working-copy.js', () => workingCopies((id) => (released.push(`working copy of ${id}`), Buffer.from('invented'))));
mock.module('../src/storage/object-store.js', () => ({
  ...noStore,
  downloadStream: async (key: string) => (released.push(`stored file ${key}`), Readable.from(['invented'])),
  downloadAsBuffer: async (key: string) => (released.push(`stored file ${key}`), Buffer.from('invented')),
  uploadStream: async () => {},
}));
const watermark = await import('../src/dlp/watermark.service.js');
mock.module('../src/dlp/watermark.service.js', () => ({
  ...watermark,
  renderTile: async ({ storageKey }: Row) => (released.push(`picture from ${storageKey}`), Buffer.from('invented')),
}));
const graph = { run: async () => (released.push('graph'), { records: [] }), close: async () => {}, executeRead: async (work: any) => work(graph) };
mock.module('../src/graph/neo4j.client.js', () => ({ default: { session: () => graph, close: async () => {} }, graphAnswers: async () => true, runReadOnlyCypher: graph.run, withReadSession: (work: any) => work(graph), withWriteSession: (work: any) => work(graph) }));

const { inngest } = await import('../src/inngest/client.js');
inngest.send = (async () => (released.push('job: graph'), { ids: [] })) as never;

const { registerRoutes } = await import('../src/routes/index.js');
const mounts: Array<[string, any]> = [];
registerRoutes({ use: (path: string, router: unknown) => mounts.push([path, router]) } as never);
const server = serve(mounts);
afterAll(() => server.close());

type Kind = 'read' | 'copy' | 'original' | 'report' | 'change';
const ENDPOINTS: Array<[Kind, string, string, unknown?]> = [
  ['read', 'GET', `/api/cases/${CASE}`],
  ['read', 'GET', `/api/cases/${CASE}/timeline`],
  ['read', 'GET', `/api/cases/${CASE}/threads`],
  ['read', 'GET', `/api/cases/${CASE}/journal`],
  ['read', 'GET', `/api/evidence/cases/${CASE}`],
  ['read', 'GET', '/api/evidence/ev-1'],
  ['read', 'GET', '/api/evidence/ev-1/timeline'],
  ['read', 'GET', '/api/evidence/ev-1/times'],
  ['read', 'GET', `/api/cases/${CASE}/fir`],
  ['read', 'GET', '/api/faces/face-1/image'],
  ['read', 'GET', `/api/graph/${CASE}/centrality`],
  ['read', 'GET', `/api/graph/${CASE}/communities`],
  ['read', 'GET', `/api/graph/${CASE}/link-predictions`],
  ['read', 'GET', `/api/graph/${CASE}/anomalies`],
  ['read', 'GET', `/api/graph/${CASE}/edges`],
  ['read', 'GET', `/api/semantic-search?caseId=${CASE}&query=invented`],
  ['copy', 'GET', '/api/evidence/ev-1/download-working-copy'],
  ['original', 'POST', '/api/evidence/ev-1/original', { reason: 'Invented reason' }],
  ['report', 'POST', `/api/cases/${CASE}/export`, {}],
  ['report', 'GET', `/api/cases/${CASE}/exports`],
  ['report', 'POST', `/api/cases/${CASE}/export/preview`, {}],
  ['report', 'GET', `/api/cases/${CASE}/export/exp-1/download`],
  ['change', 'POST', '/api/evidence/ev-1/reprocess'],
  ['change', 'POST', '/api/evidence/ev-1/collection', { source: 'phone of the informant' }],
  ['change', 'POST', '/api/evidence/ev-1/time-explanations', { explanation: 'A list printed by the exchange' }],
];

/** Only a supervisor or a station head makes reports. A copy of a SENSITIVE file also needs an approved grant: evidence-download-authz.test.ts. */
const ACCOUNTS: Array<{ id: string; role: string; station?: string; may: Kind[] }> = [
  { id: 'owner', role: 'INSPECTOR', station: 'ps-1', may: ['read', 'copy', 'original', 'change'] },
  { id: 'owner', role: 'ANALYST', station: 'ps-1', may: ['read'] },
  { id: 'owner', role: 'FORENSIC_EXPERT', station: 'ps-1', may: ['read', 'copy', 'original'] },
  { id: 'viewer', role: 'INSPECTOR', station: 'ps-1', may: ['read'] },
  { id: 'supervisor', role: 'SUPERVISOR', station: 'ps-1', may: ['read', 'copy', 'original', 'report', 'change'] },
  { id: 'head', role: 'STATION_HEAD', station: 'ps-1', may: ['read', 'copy', 'original', 'report', 'change'] },
  { id: 'other-head', role: 'STATION_HEAD', station: 'ps-2', may: [] },
  // An assignment gives these three nothing, not even one with every right.
  { id: 'owner', role: 'CYBER_SECURITY_HEAD', station: 'ps-1', may: [] },
  { id: 'owner', role: 'UPLOADER', station: 'ps-1', may: [] },
  { id: 'owner', role: 'PROSECUTOR', station: 'ps-1', may: [] },
  { id: 'hands-in', role: 'UPLOADER', station: 'ps-1', may: [] },
  // The account got another designation; what it was assigned to for uploads does not open for that.
  { id: 'hands-in', role: 'INSPECTOR', station: 'ps-1', may: [] },
  { id: 'unassigned', role: 'INSPECTOR', station: 'ps-1', may: [] },
  { id: 'elsewhere', role: 'INSPECTOR', station: 'ps-1', may: [] },
  { id: 'revoked', role: 'INSPECTOR', station: 'ps-1', may: [] },
  { id: 'expired', role: 'INSPECTOR', station: 'ps-1', may: [] },
  { id: 'other-station', role: 'SUPERVISOR', station: 'ps-2', may: [] },
  { id: 'no-station', role: 'SUPERVISOR', may: [] },
  { id: 'admin', role: 'ADMIN', may: [] },
  { id: 'auditor', role: 'AUDIT_LOGGER', may: [] },
];

const as = ({ id, role, station }: { id: string; role: string; station?: string }) => {
  const person = { id, role, name: 'Invented Officer', email: `${id}@example.test`, ...(station ? { policeStationId: station } : {}) };
  session = fakeSession(person);
};
async function ask(method: string, path: string, body?: unknown) {
  const res = await fetch(`${server.url}${path}`, {
    method,
    ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
  });
  await res.arrayBuffer();
  return res.status;
}
const REFUSED = [401, 403];

beforeEach(() => {
  classification = 'ROUTINE';
  released.length = 0;
});

describe('access to one case', () => {
  for (const account of ACCOUNTS) {
    it(`${account.id} (${account.role}): ${account.may.join(', ') || 'nothing'}`, async () => {
      as(account);
      for (const [kind, method, path, body] of ENDPOINTS) {
        released.length = 0;
        const status = await ask(method, path, body);
        const may = account.may.includes(kind);
        expect([method, path, REFUSED.includes(status) ? 'refused' : status < 400 ? 'answered' : status]).toEqual([method, path, may ? 'answered' : 'refused']);
        if (!may) expect([path, released]).toEqual([path, []]);
      }
    });
  }

  it('a RESTRICTED case is closed to the supervisor and the head of the station who are not on it', async () => {
    classification = 'RESTRICTED';
    for (const [id, role] of [['supervisor', 'SUPERVISOR'], ['head', 'STATION_HEAD']] as const) {
      as({ id, role, station: 'ps-1' });
      for (const [, method, path, body] of ENDPOINTS) expect([role, path, await ask(method, path, body)]).toEqual([role, path, 403]);
    }
    expect(released).toEqual([]);
  });

  it('stops for a session that has not given a code, whatever the account', async () => {
    as(ACCOUNTS[0]!);
    session = { ...session, session: { ...session.session, twoFactorVerifiedAt: null as never } };
    for (const [, method, path, body] of ENDPOINTS) expect([path, await ask(method, path, body)]).toEqual([path, 403]);
    expect(released).toEqual([]);
  });
});

describe('searching other cases for the sake of this one', () => {
  const search = () => ask('POST', '/api/search/cross-scope', { query: 'Invented Name', purposeCode: 'ACTIVE_INVESTIGATION', linkedCaseId: CASE });

  it('needs an assignment that is neither over nor taken back', async () => {
    for (const id of ['unassigned', 'revoked', 'expired']) {
      as({ id, role: 'INSPECTOR', station: 'ps-1' });
      expect([id, await search()]).toEqual([id, 403]);
    }
    as({ id: 'owner', role: 'INSPECTOR', station: 'ps-1' });
    expect(await search()).toBe(200);
  });
});

describe('naming a case one is on does not open another', () => {
  // Has the right to copy, on the cases of the other station.
  beforeEach(() => as({ id: 'other-station', role: 'SUPERVISOR', station: 'ps-2' }));

  it('in the query or the body, for a file, a face or a job', async () => {
    for (const path of ['/api/evidence/ev-1', '/api/evidence/ev-1/download-working-copy', '/api/faces/face-1/image']) {
      expect([path, await ask('GET', `${path}?caseId=${OTHER}`)]).toEqual([path, 403]);
    }
    expect(await ask('POST', '/api/evidence/ev-1/reprocess', { caseId: OTHER })).toBe(403);
    expect(released).toEqual([]);
  });

  it('in the path, for an export made from another case', async () => {
    expect(await ask('GET', `/api/cases/${OTHER}/export/exp-1/download`)).toBe(404);
    expect(released).toEqual([]);
  });
});
