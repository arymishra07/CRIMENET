/** An analyst starts checks and decides nothing; a forensic expert writes opinions and changes no result; and who could approve is named. */
import { afterAll, beforeEach, describe, expect, it, mock } from 'bun:test';
import { fakeSession } from './helpers/http.js';

type Row = Record<string, any>;
let session = fakeSession({ id: 'officer', role: 'ANALYST', policeStationId: 'ps-1' });
let file: Row = {};
let opinions: Row[] = [];
let jobs: Row[] = [];
let leads: Row[] = [];
let assigned: Row[] = [];
let classification = 'ROUTINE';
const run: string[] = [];

const db: Row = {
  case: { findUnique: async ({ where }: Row) => ({ id: where.id, policeStationId: 'ps-1', classification }) },
  caseAssignment: {
    findFirst: async () => ({ role: assigned.find(({ userId }) => userId === session.user.id)?.role ?? 'CO_INVESTIGATOR' }),
    findMany: async ({ where }: Row) => assigned.filter((row) => where.OR.some((one: Row) => one.userId === row.userId && !one.role.notIn.includes(row.role))),
  },
  breakGlassGrant: { findFirst: async () => null },
  personCase: { findMany: async () => [{ id: 'l1', personId: 'p1', role: 'VICTIM', sensitivity: 'VICTIM_SEXUAL_OFFENCE', person: { fullName: 'Sunita Deshmukh', aliases: [], isMinor: false, caseLinks: [] } }] },
  personNameReading: { findMany: async () => [] }, ownership: { findMany: async () => [] },
  evidenceFile: { findUnique: async ({ where }: Row) => (where.id === 'ev-1' ? { ...file, expertOpinions: [...opinions].reverse() } : null) },
  expertOpinion: { create: async ({ data }: Row) => (opinions.push({ id: `o-${opinions.length + 1}`, createdAt: new Date(), ...data }), opinions.at(-1)) },
  outboxEvent: { create: async ({ data }: Row) => void jobs.push(data) },
  user: { findMany: async ({ where }: Row) => (where.role ? leads.filter((lead) => where.role.in.includes(lead.role) && lead.id !== where.id.not) : [{ id: 'expert', name: 'Expert' }]) },
};
mock.module('../src/lib/db.js', () => ({ default: db }));
mock.module('../src/lib/auth.js', () => ({ auth: { api: { getSession: async () => session } } }));
mock.module('../src/audit/audit.service.js', () => ({ audit: { record: async () => {}, recordRead: async () => {} }, logAuditAction: async () => {} }));
mock.module('../src/inngest/steps/find-copies.step.js', () => ({ findCopiesStep: async ({ evidenceFileId, caseId }: Row) => void run.push(`copies ${caseId}/${evidenceFileId}`) }));
mock.module('../src/evidence/times/read-file-times.js', () => ({ readFileTimesStep: async ({ evidenceFileId, mimeType }: Row) => void run.push(`times ${evidenceFileId} ${mimeType}`), READER_VERSION: 't' }));

const { serve } = await import('./helpers/http.js');
const { evidenceChecksRouter } = await import('../src/routes/evidence-checks.routes.js');
const { caseRouter } = await import('../src/routes/case.routes.js');
const { checkEvidence } = await import('../src/inngest/functions/check-evidence.js');
const server = serve([['/api/evidence', evidenceChecksRouter], ['/api/cases', caseRouter]]);
afterAll(() => server.close());

const as = (role: string, id = 'officer') => (session = fakeSession({ id, role, policeStationId: 'ps-1' }));
async function call(method: string, path: string, body: object = {}) {
  const res = await fetch(`${server.url}/api/${path}`, { method, ...(method === 'GET' ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) });
  return { status: res.status, body: (await res.json()) as Row };
}

beforeEach(() => {
  as('ANALYST');
  file = { caseId: 'case-1', detectedMimeType: 'image/jpeg', scanStatus: 'CLEAN', processingStatus: 'COMPLETED', processingError: null };
  opinions = [];
  jobs = [];
  leads = [{ id: 'sup', name: 'Supervisor', role: 'SUPERVISOR', policeStationId: 'ps-1' }, { id: 'head', name: 'Head', role: 'STATION_HEAD', policeStationId: 'ps-1' }, { id: 'far', name: 'Far', role: 'SUPERVISOR', policeStationId: 'ps-2' }];
  assigned = [];
  classification = 'ROUTINE';
  run.length = 0;
});

describe('starting checks', () => {
  it('queues the checks alone, not a new reading', async () => {
    expect((await call('POST', 'evidence/ev-1/checks')).status).toBe(202);
    expect(jobs).toMatchObject([{ topic: 'evidence.check-requested', payload: { evidenceFileId: 'ev-1', caseId: 'case-1', mimeType: 'image/jpeg' } }]);
    const step = { run: (_name: string, work: () => unknown) => work() };
    const check = () => (checkEvidence as unknown as Row)['fn']({ event: { data: jobs[0]!['payload'] }, step });
    await check();
    expect(run).toEqual(['times ev-1 image/jpeg', 'copies case-1/ev-1']);
    // Found changed outside the application between the request and the job.
    file['changedOutsideAt'] = new Date();
    expect(await check()).toEqual({ checked: null });
    expect(run).toHaveLength(2);
    expect((await call('POST', 'evidence/ev-1/checks')).status).toBe(409);
  });

  it('is refused for a file that may not be opened, to a view-only assignment, and to an expert', async () => {
    file['scanStatus'] = 'QUARANTINED';
    file['processingStatus'] = 'QUARANTINED';
    expect((await call('POST', 'evidence/ev-1/checks')).status).toBe(409);
    assigned = [{ userId: 'officer', role: 'VIEWER' }];
    expect((await call('POST', 'evidence/ev-1/checks')).status).toBe(403);
    assigned = [];
    as('FORENSIC_EXPERT');
    expect((await call('POST', 'evidence/ev-1/checks')).status).toBe(403);
    expect(jobs).toEqual([]);
  });
});

describe('an opinion', () => {
  const opinion = 'The picture of Sunita Deshmukh was saved twice';
  it('is written by a forensic expert, stays beside a later one, and names no protected person', async () => {
    as('FORENSIC_EXPERT', 'expert');
    expect((await call('POST', 'evidence/ev-1/opinions', { opinion: 'short' })).status).toBe(400);
    expect((await call('POST', 'evidence/ev-1/opinions', { opinion })).status).toBe(201);
    expect((await call('POST', 'evidence/ev-1/opinions', { opinion: 'I no longer think so' })).status).toBe(201);
    as('INSPECTOR');
    const { body } = await call('GET', 'evidence/ev-1/opinions');
    expect(body['data'].map((one: Row) => [one['author'], one['opinion']])).toEqual([['Expert', 'I no longer think so'], ['Expert', 'The picture of [Protected person 1] was saved twice']]);
  });

  it('is not written by anybody else', async () => {
    for (const role of ['INSPECTOR', 'SUPERVISOR', 'STATION_HEAD', 'ANALYST', 'UPLOADER', 'ADMIN']) {
      as(role);
      expect([role, (await call('POST', 'evidence/ev-1/opinions', { opinion })).status]).toEqual([role, 403]);
    }
    expect(opinions).toEqual([]);
  });
});

describe('who could approve', () => {
  const names = async () => (await call('GET', 'cases/case-1/approvers')).body['data'].map(({ name }: Row) => name);

  it('is the supervisor and the head of the station of the case, without the one who asks', async () => {
    as('INSPECTOR');
    expect(await names()).toEqual(['Supervisor', 'Head']);
    as('SUPERVISOR', 'sup');
    expect(await names()).toEqual(['Head']);
  });

  it('is nobody at a station with one supervisor and no head', async () => {
    leads = leads.filter(({ id }) => id !== 'head');
    as('SUPERVISOR', 'sup');
    expect(await names()).toEqual([]);
  });

  it('is only somebody assigned to it when the case is RESTRICTED', async () => {
    classification = 'RESTRICTED';
    assigned = [{ userId: 'far', role: 'OWNER' }, { userId: 'head', role: 'VIEWER' }];
    as('INSPECTOR');
    expect(await names()).toEqual(['Far']);
  });
});
