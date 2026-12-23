/** Case overview, journal and case creation: authorised per case, audited, protected names hidden. */
import { afterAll, beforeEach, describe, expect, it, mock } from 'bun:test';
import { fakeSession } from './helpers/http.js';

let session = fakeSession({ id: 'insp-1', role: 'INSPECTOR', policeStationId: 'station-1' });
let assigned = new Set<string>();
const audits: Array<Record<string, unknown>> = [];
const record = async (event: Record<string, unknown>) => void audits.push(event);
const writes: Array<{ model: string; data: any }> = [];
const linkedWheres: any[] = [];

const person = (fullName: string, isMinor = false) => ({ fullName, aliases: ['alias'], isMinor, caseLinks: [] });
const ownLinks = [
  { id: 'pc-1', personId: 'p-open', role: 'SUSPECT', sensitivity: 'NONE', person: person('Open Person') },
  { id: 'pc-2', personId: 'p-hidden', role: 'VICTIM', sensitivity: 'VICTIM_SEXUAL_OFFENCE', person: person('Secret Name') },
];
const create = (model: string) => async ({ data }: { data: any }) => {
  writes.push({ model, data });
  return { id: `${model}-new`, ...data };
};

mock.module('../src/lib/auth.js', () => ({ auth: { api: { getSession: async () => session } } }));
mock.module('../src/audit/audit.service.js', () => ({ audit: { record, recordRead: record }, logAuditAction: record }));
mock.module('../src/lib/db.js', () => ({
  default: {
    case: {
      findUnique: async ({ where }: { where: { id: string } }) => ({
        id: where.id,
        policeStationId: 'station-1',
        classification: 'ROUTINE',
        firNumber: '7',
        firYear: 2026,
        offenceSection: null,
        offenceSections: [],
        assignments: [{ role: 'OWNER', user: { id: 'insp-1', name: 'Stored Officer', role: 'INSPECTOR' } }],
      }),
      create: create('case'),
    },
    outboxEvent: { create: create('outboxEvent') },
    caseAssignment: {
      findFirst: async ({ where }: { where: { caseId: string } }) => (assigned.has(where.caseId) ? { role: 'OWNER' } : null),
      findMany: async () => [...assigned].map((caseId) => ({ caseId })),
    },
    breakGlassGrant: { findFirst: async () => null, findMany: async () => [] },
    personCase: {
      findMany: async ({ where }: { where: any }) => {
        if (where.personId) {
          linkedWheres.push(where);
          return [];
        }
        return ownLinks;
      },
    },
    ownership: {
      findMany: async ({ where }: { where: any }) =>
        where.personId ? [{ phoneId: 'ph-hidden', bankAccountId: null, vehicleId: null }] : [],
    },
    callRecord: {
      groupBy: async ({ by }: { by: string[] }) =>
        by[0] === 'callerPhoneId'
          ? [{ callerPhoneId: 'ph-hidden', _count: { _all: 2 } }]
          : [{ calleePhoneId: 'ph-open', _count: { _all: 5 } }],
    },
    phone: {
      findMany: async () => [
        { id: 'ph-hidden', number: '+910000000001', carrier: null },
        { id: 'ph-open', number: '+910000000002', carrier: null },
      ],
    },
    transaction: { groupBy: async () => [] },
    personUnmaskLog: { findMany: async () => [] },
    personNameReading: { findMany: async () => [] },
    bankAccount: { findMany: async () => [] },
    evidenceFile: { groupBy: async () => [{ processingStatus: 'FAILED', _count: { _all: 3 } }], findMany: async () => [{ sourceType: 'FIR', firStanding: null }, { sourceType: null, firStanding: 'FORM' }, { sourceType: 'CDR', firStanding: 'FORM' }] },
    entityResolutionCandidate: { count: async () => 4 },
    caseJournalEntry: { count: async () => 0, findMany: async () => [], create: create('journal') },
    user: { findMany: async () => [] },
    policeStation: { findUnique: async () => ({ id: 'station-1' }) },
    offenceSection: { count: async () => 1 },
  },
}));

const { serve } = await import('./helpers/http.js');
const { caseRouter } = await import('../src/routes/case.routes.js');
const server = serve([['/api/cases', caseRouter]]);
afterAll(() => server.close());

const send = (method: string, path: string, body?: unknown) =>
  fetch(`${server.url}/api/cases${path}`, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

beforeEach(() => {
  session = fakeSession({ id: 'insp-1', role: 'INSPECTOR', policeStationId: 'station-1' });
  assigned = new Set(['case-mine']);
  audits.length = 0;
  writes.length = 0;
  linkedWheres.length = 0;
});

describe('GET /api/cases/:caseId/overview', () => {
  it('refuses a case the caller is not assigned to, and audits the refusal', async () => {
    const res = await send('GET', '/case-other/overview');
    expect(res.status).toBe(403);
    expect(audits.some((a) => a.outcome === 'DENIED' && a.caseId === 'case-other')).toBeTrue();
  });

  it('returns stored data, audits the read and never sends a protected identity', async () => {
    const res = await send('GET', '/case-mine/overview');
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).not.toContain('Secret Name');
    expect(text).not.toContain('+910000000001');
    expect(text).not.toContain('p-hidden');
    expect(text).not.toContain('ph-hidden');
    const { data } = JSON.parse(text);
    expect(data.officers).toEqual([{ id: 'insp-1', name: 'Stored Officer', userRole: 'INSPECTOR', assignmentRole: 'OWNER' }]);
    expect(data.offenceSections).toEqual([]);
    expect(data.phones.items.map((p: any) => [p.number, p.protected])).toEqual([['+910000000002', false], [null, true]]);
    expect(data.evidence).toEqual({ total: 3, byStatus: { FAILED: 3 }, fir: 1, looksLikeFir: 2, waiting: 0 });
    expect(data.pendingReviews).toBe(4);
    expect(linkedWheres[0].case).toEqual({ id: { in: ['case-mine'] } });
    expect(audits.some((a) => a.action === 'READ' && a.caseId === 'case-mine')).toBeTrue();
  });

  it('sends null, not zero, for sections the role may not see', async () => {
    session = fakeSession({ id: 'fx-1', role: 'FORENSIC_EXPERT' });
    const { data } = (await (await send('GET', '/case-mine/overview')).json()) as any;
    expect(data.phones).toBeNull();
    expect(data.accounts).toBeNull();
    expect(data.pendingReviews).toBeNull();
  });
});

describe('POST /api/cases/:caseId/journal', () => {
  it('records the entry under the signed-in user and audits it', async () => {
    const res = await send('POST', '/case-mine/journal', { kind: 'NOTE', summary: 'Seen', userId: 'someone-else' });
    expect(res.status).toBe(201);
    expect(writes).toEqual([{ model: 'journal', data: { caseId: 'case-mine', userId: 'insp-1', kind: 'NOTE', summary: 'Seen', refs: [] } }]);
    expect(audits.some((a) => a.action === 'CASE_UPDATE' && a.caseId === 'case-mine')).toBeTrue();
  });

  it('refuses another case, a read-only role and a system-only kind', async () => {
    expect((await send('POST', '/case-other/journal', { kind: 'NOTE', summary: 'x' })).status).toBe(403);
    expect((await send('POST', '/case-mine/journal', { kind: 'EXPORT', summary: 'x' })).status).toBe(400);
    session = fakeSession({ id: 'an-1', role: 'ANALYST' });
    expect((await send('POST', '/case-mine/journal', { kind: 'NOTE', summary: 'x' })).status).toBe(403);
    expect(writes).toEqual([]);
  });
});

describe('POST /api/cases', () => {
  const body = {
    firNumber: '7',
    firYear: 2026,
    policeStationId: 'station-1',
    offenseType: 'Theft',
    narrative: 'What happened',
    occurredAt: '2026-12-01T10:00:00Z',
    registeredAt: '2026-12-01T11:00:00Z',
    offenceSectionIds: ['sec-1'],
  };

  it('assigns the registering officer and audits the case', async () => {
    const res = await send('POST', '/', body);
    expect(res.status).toBe(201);
    expect(writes[0]!.data.assignments).toEqual({ create: { userId: 'insp-1', role: 'OWNER', grantedById: 'insp-1' } });
    expect(writes[0]!.data.offenceSectionId).toBe('sec-1');
    expect(writes[0]!.data.offenceSectionIds).toBeUndefined();
    expect(audits.some((a) => a.action === 'CASE_CREATE' && a.caseId === 'case-new')).toBeTrue();
    // The map scores are redone, so the new case shows without waiting for the schedule.
    expect(writes.some((w) => w.model === 'outboxEvent' && w.data.topic === 'map.zones.refresh')).toBeTrue();
  });

  it('refuses another station for an inspector and for a station supervisor', async () => {
    expect((await send('POST', '/', { ...body, policeStationId: 'station-2' })).status).toBe(403);
    session = fakeSession({ id: 'sup-1', role: 'SUPERVISOR', policeStationId: 'station-1' });
    expect((await send('POST', '/', { ...body, policeStationId: 'station-2' })).status).toBe(403);
    expect(writes).toEqual([]);
  });
});
