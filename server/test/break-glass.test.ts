/** Emergency access: opens late, views only, is always alerted, and must be reviewed by someone else. */
import { afterAll, beforeEach, describe, expect, it, mock } from 'bun:test';
import { fakeSession } from './helpers/http.js';

const officer = { id: 'insp-1', role: 'INSPECTOR', policeStationId: 'ps-1' };
const supervisor = { id: 'sup-1', role: 'SUPERVISOR', policeStationId: 'ps-1' };
let session = fakeSession(officer);
let assigned = false;
let unanswered: { id: string } | null = null;
let grant: any = null;
let late: any[] = [];
const created: any[] = [];
const alerts: any[] = [];
const audits: any[] = [];
let requestWhere: any;
let roleNow: string | null = null;
let reviewed = new Set<string>();

const tx = {
  breakGlassGrant: {
    create: async ({ data }: any) => {
      created.push(data);
      return { id: 'bg-1', expiresAt: data.expiresAt, notifiedSupervisorId: data.notifiedSupervisorId };
    },
  },
  securityAlert: { create: async ({ data }: any) => void alerts.push(data) },
};

mock.module('../src/lib/auth.js', () => ({ auth: { api: { getSession: async () => session } } }));
mock.module('../src/lib/db.js', () => ({
  default: {
    case: {
      findUnique: async ({ where }: any) => ({ id: where.id, policeStationId: 'ps-1', classification: 'ROUTINE' }),
      findUniqueOrThrow: async () => ({ policeStationId: 'ps-1' }),
    },
    caseAssignment: { findFirst: async () => (assigned ? { role: 'OWNER' } : null), findMany: async () => [] },
    accessRequest: { findFirst: async ({ where }: any) => ((requestWhere = where), unanswered) },
    user: { findFirst: async () => ({ id: 'sup-1' }), findUnique: async () => ({ role: roleNow ?? session.user.role, banned: false }) },
    breakGlassGrant: {
      findFirst: async () => null,
      findMany: async () => late,
      findUnique: async () => grant,
      updateMany: async ({ where }: any) => {
        if (reviewed.has(where.id)) return { count: 0 };
        reviewed.add(where.id);
        return { count: 1 };
      },
    },
    securityAlert: { create: async ({ data }: any) => void alerts.push(data) },
    $transaction: async (run: (client: typeof tx) => unknown) => run(tx),
  },
}));
const record = async (event: unknown) => void audits.push(event);
mock.module('../src/audit/audit.service.js', () => ({ audit: { record, recordRead: record }, logAuditAction: record }));

const { serve } = await import('./helpers/http.js');
const { breakGlassRouter } = await import('../src/routes/break-glass.routes.js');
const { flagUnreviewedBreakGlass } = await import('../src/access/break-glass.service.js');
const server = serve([['/api/access/break-glass', breakGlassRouter]]);
afterAll(() => server.close());

const post = (path: string, body: unknown) =>
  fetch(`${server.url}/api/access/break-glass${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
const invoke = () => post('', { caseId: 'case-9', reason: 'Suspect is moving tonight, no answer from the owning station' });
const verdict = () => post('/bg-1/review', { verdict: 'LEGITIMATE', reason: 'Checked with the duty officer' });

beforeEach(() => {
  session = fakeSession(officer);
  assigned = false;
  unanswered = { id: 'req-1' };
  grant = { userId: 'insp-1', caseId: 'case-9', case: { policeStationId: 'ps-1' } };
  late = [];
  created.length = 0;
  alerts.length = 0;
  audits.length = 0;
  reviewed = new Set();
});

describe('taking emergency access', () => {
  it('is refused until an urgent request for the case has gone unanswered', async () => {
    unanswered = null;
    expect((await invoke()).status).toBe(403);
    expect(created).toHaveLength(0);
    expect(requestWhere).toMatchObject({ requesterId: 'insp-1', urgency: 'URGENT', items: { some: { evidenceFile: { caseId: 'case-9' } } } });
  });

  it('lasts at most four hours and raises an alert and an audit entry', async () => {
    expect((await invoke()).status).toBe(201);
    expect(created).toHaveLength(1);
    expect(created[0].expiresAt.getTime() - Date.now()).toBeLessThanOrEqual(4 * 60 * 60 * 1000);
    expect(created[0].notifiedSupervisorId).toBe('sup-1');
    expect(alerts.map((a) => a.kind)).toEqual(['BREAK_GLASS']);
    expect(audits.some((a) => a.action === 'ACCESS_BREAK_GLASS')).toBeTrue();
  });

  it('is refused to someone who can already view the case', async () => {
    assigned = true;
    expect((await invoke()).status).toBe(409);
    expect(created).toHaveLength(0);
  });

  it('needs a real reason', async () => {
    const response = await post('', { caseId: 'case-9', reason: 'urgent' });
    expect(response.status).toBe(400);
    expect(created).toHaveLength(0);
  });
});

describe('reviewing emergency access', () => {
  it('records one verdict from a supervisor of the station', async () => {
    session = fakeSession(supervisor);
    expect((await verdict()).status).toBe(200);
    expect((await verdict()).status).toBe(409);
  });

  it('may come from the station head, and not from somebody whose designation changed a moment ago', async () => {
    session = fakeSession({ id: 'head-1', role: 'STATION_HEAD', policeStationId: 'ps-1' });
    roleNow = 'INSPECTOR';
    expect((await verdict()).status).toBe(403);
    expect(reviewed.size).toBe(0);
    roleNow = null;
    expect((await verdict()).status).toBe(200);
  });

  it('cannot be done by the officer, by the person who took it, or from another station', async () => {
    expect((await verdict()).status).toBe(403);
    session = fakeSession(supervisor);
    grant = { userId: 'sup-1', caseId: 'case-9', case: { policeStationId: 'ps-1' } };
    expect((await verdict()).status).toBe(403);
    grant = { userId: 'insp-1', caseId: 'case-9', case: { policeStationId: 'ps-2' } };
    expect((await verdict()).status).toBe(404);
    expect(reviewed.size).toBe(0);
  });

  it('flags a record nobody reviewed within a day, once', async () => {
    late = [{ id: 'bg-1', userId: 'insp-1', caseId: 'case-9' }];
    expect(await flagUnreviewedBreakGlass()).toBe(1);
    expect(await flagUnreviewedBreakGlass()).toBe(0);
    expect(alerts.map((a) => a.kind)).toEqual(['BREAK_GLASS_UNREVIEWED']);
  });
});
