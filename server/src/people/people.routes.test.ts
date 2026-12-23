/** People list and profile: a user sees only what belongs to cases they may read. */
import { afterAll, beforeEach, describe, expect, it, mock } from 'bun:test';
import { fakeSession } from '../../test/helpers/http.js';

let session = fakeSession({ id: 'insp-1', role: 'INSPECTOR', policeStationId: 'ps-1' });
const audits: Array<Record<string, unknown>> = [];
const record = async (event: Record<string, unknown>) => void audits.push(event);
let listArgs: any;
let sightingArgs: any;

/** The signed-in inspector is assigned to `case-mine` only. */
const MINE = 'case-mine';
const OTHER = 'case-other';
const when = new Date('2026-01-02T03:04:05.000Z');

const link = (caseId: string, sensitivity = 'NONE') => ({
  caseId,
  role: 'SUSPECT',
  sensitivity,
  case: {
    firNumber: `FIR-${caseId}`,
    firYear: 2026,
    offenseType: 'THEFT',
    status: 'OPEN',
    classification: 'ROUTINE',
    policeStation: { name: 'Sample station' },
  },
});

let people: Record<string, any> = {};
let ownerships: any[] = [];
let associations: any[] = [];
let merges: any[] = [];
let readings: any[] = [];
let sensitiveIds: string[] = [];

const person = (id: string, caseIds: string[], extra: Record<string, unknown> = {}) => ({
  id,
  fullName: `Name of ${id}`,
  aliases: [`alias-${id}`],
  dateOfBirth: when,
  gender: null,
  isMinor: false,
  status: 'IDENTIFIED',
  identitySource: null,
  caseLinks: caseIds.map((c) => link(c)),
  ...extra,
});

const phoneClaim = (id: string, number: string, sourceCase: string | null) => ({
  id,
  confirmed: true,
  reliability: 'HIGH',
  confidenceScore: 1,
  phone: { number, carrier: null, deviceHistory: [] },
  vehicle: null,
  bankAccount: null,
  sourceEvidence: sourceCase ? { caseId: sourceCase } : null,
});

mock.module('../lib/auth.js', () => ({ auth: { api: { getSession: async () => session } } }));
mock.module('../audit/audit.service.js', () => ({ audit: { record, recordRead: record }, logAuditAction: record }));
mock.module('../lib/db.js', () => ({
  default: {
    caseAssignment: { findMany: async () => [{ caseId: MINE }] },
    breakGlassGrant: { findMany: async () => [] },
    case: {
      findMany: async ({ where }: any) => {
        const [scope, wanted] = where.AND;
        return wanted.id.in.filter((id: string) => scope.id.in.includes(id)).map((id: string) => ({ id }));
      },
    },
    person: {
      findUnique: async ({ where }: any) => people[where.id] ?? null,
      count: async () => Object.keys(people).length,
      findMany: async (args: any) => {
        listArgs = args;
        const wanted: string[] | undefined = args.where.id?.in;
        return Object.values(people).filter((p: any) => !wanted || wanted.includes(p.id));
      },
    },
    personCase: {
      // Two records with one name, and texts of a case, are tested against a real database in `protected-names.test.ts`.
      findMany: async ({ where }: any) =>
        where.person || !where.personId ? [] : sensitiveIds.filter((id) => where.personId.in.includes(id)).map((personId) => ({ personId })),
    },
    personUnmaskLog: { findMany: async () => [] },
    ownership: { findMany: async () => ownerships },
    familyOrAssociate: { findMany: async () => associations },
    coOccurrence: { findMany: async (args: any) => ((sightingArgs = args), []) },
    faceEmbedding: { findMany: async () => [] },
    personMerge: { findMany: async () => merges },
    personNameReading: { findMany: async () => readings },
    evidenceFile: { findMany: async () => [] },
  },
}));

const { serve } = await import('../../test/helpers/http.js');
const { peopleRouter } = await import('../routes/people.routes.js');
const server = serve([['/api/people', peopleRouter]]);
afterAll(() => server.close());

const get = async (url: string) => {
  const res = await fetch(`${server.url}${url}`);
  return { status: res.status, body: (await res.json()) as any };
};

beforeEach(() => {
  session = fakeSession({ id: 'insp-1', role: 'INSPECTOR', policeStationId: 'ps-1' });
  audits.length = 0;
  listArgs = undefined;
  sightingArgs = undefined;
  people = { p1: person('p1', [MINE]) };
  ownerships = [];
  associations = [];
  merges = [];
  readings = [];
  sensitiveIds = [];
});

describe('GET /api/people', () => {
  it('asks only for people in readable cases and audits the read', async () => {
    const res = await get('/api/people');
    expect(res.status).toBe(200);
    expect(listArgs.where.caseLinks).toEqual({ some: { case: { id: { in: [MINE] } } } });
    expect(res.body.data.people[0]).toMatchObject({ id: 'p1', fullName: 'Name of p1', isRedacted: false });
    expect(audits.some((a) => a.action === 'READ' && a.resourceType === 'person')).toBeTrue();
  });

  it('withholds a protected name and never searches protected people by name', async () => {
    sensitiveIds = ['p1'];
    const res = await get('/api/people?q=Name');
    expect(res.body.data.people[0]).toMatchObject({ fullName: null, aliases: [], isRedacted: true });
    expect(listArgs.where.AND).toContainEqual({ isMinor: false });
    expect(listArgs.where.AND).toContainEqual({ caseLinks: { none: { sensitivity: { not: 'NONE' } } } });
  });

  it('refuses a role without person access and rejects bad query values', async () => {
    expect((await get('/api/people?pageSize=1000')).status).toBe(400);
    expect((await get('/api/people?status=nobody')).status).toBe(400);
    session = fakeSession({ id: 'adm-1', role: 'ADMIN' });
    expect((await get('/api/people')).status).toBe(403);
    expect(listArgs).toBeUndefined();
  });
});

describe('GET /api/people/:id', () => {
  it('answers 404 for a person outside the user\'s cases and audits the refusal', async () => {
    people = { p9: person('p9', [OTHER]) };
    const res = await get('/api/people/p9');
    expect(res.status).toBe(404);
    expect(JSON.stringify(res.body)).not.toContain('Name of p9');
    expect(audits.some((a) => a.action === 'PERMISSION_DENIED' && a.resourceId === 'p9')).toBeTrue();
  });

  it('leaves out cases, assets and relations from cases the user cannot read', async () => {
    people = { p1: person('p1', [MINE, OTHER]), p2: person('p2', [MINE]) };
    ownerships = [
      phoneClaim('o1', '+910000000001', MINE),
      phoneClaim('o2', '+910000000002', OTHER),
      // No source: cannot be attributed, and this user does not read every case of p1.
      phoneClaim('o3', '+910000000003', null),
    ];
    associations = [
      {
        id: 'a1', personAId: 'p1', personBId: 'p2', associationType: 'ASSOCIATE',
        reliability: 'LOW', confidenceScore: 0.5, sourceEvidence: { caseId: OTHER },
      },
    ];
    const res = await get('/api/people/p1');
    expect(res.status).toBe(200);
    expect(res.body.data.cases.map((c: any) => c.caseId)).toEqual([MINE]);
    expect(res.body.data.assets.phones.map((p: any) => p.number)).toEqual(['+910000000001']);
    expect(res.body.data.relationships).toEqual([]);
    expect(sightingArgs.where.case).toEqual({ id: { in: [MINE] } });
    expect(res.body.data.dateOfBirth).toBe(when.toISOString());
  });

  it('shows unsourced rows only when every case of the person is readable', async () => {
    ownerships = [phoneClaim('o3', '+910000000003', null)];
    const res = await get('/api/people/p1');
    expect(res.body.data.assets.phones).toHaveLength(1);
  });

  it('lists a merge only when the merged record\'s cases are readable', async () => {
    const merge = (id: string, caseId: string) => ({
      id, sourceId: `old-${id}`, targetId: 'p1', reason: 'same person', mergedAt: when, undoneAt: null,
      sourceSnapshot: { fullName: `Old ${id}`, caseLinks: [{ caseId, sensitivity: 'NONE' }] },
      mergedBy: { name: 'Sample supervisor' },
      sourcePerson: { fullName: `Old ${id}`, isMinor: false },
      targetPerson: { fullName: 'Name of p1', isMinor: false },
    });
    merges = [merge('m1', MINE), merge('m2', OTHER)];
    const res = await get('/api/people/p1');
    expect(res.body.data.merges.map((m: any) => m.id)).toEqual(['m1']);
  });

  it('redacts a protected person, including identifiers', async () => {
    people = { p1: person('p1', [MINE], { isMinor: true }) };
    ownerships = [phoneClaim('o1', '+910000000001', MINE)];
    const res = await get('/api/people/p1');
    expect(res.body.data).toMatchObject({ fullName: null, aliases: [], dateOfBirth: null, isRedacted: true });
    expect(res.body.data.assets.phones[0].number).toBe('[REDACTED]');
    expect(JSON.stringify(res.body)).not.toContain('Name of p1');
    expect(JSON.stringify(res.body)).not.toContain('+910000000001');
  });
});

describe('GET /api/people/:id, what the files wrote', () => {
  it('withholds the written name of a protected person', async () => {
    people.p1 = person('p1', [MINE], { isMinor: true });
    readings = [{ id: 'r1', evidenceFileId: 'f1', wording: 'Written Name', label: 'witness', role: 'WITNESS', page: 2, evidenceFile: { originalFileName: 'fir.pdf' } }];
    const res = await get('/api/people/p1');
    expect(res.body.data.nameReadings).toEqual([
      { id: 'r1', evidenceFileId: 'f1', fileName: '[REDACTED]', wording: '[REDACTED]', label: 'witness', role: 'WITNESS', page: 2 },
    ]);
    expect(res.body.data.scoreBasis).toBe('RULE_OF_THUMB');
  });
});
