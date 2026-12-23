/** Merge review: every route is checked against the cases it touches, and protected names are withheld. */
import { afterAll, beforeEach, describe, expect, it, mock } from 'bun:test';
import { fakeSession } from './helpers/http.js';

let session = fakeSession({ id: 'insp-1', role: 'INSPECTOR', policeStationId: 'ps-1' });
/** The inspector is assigned to `case-mine` only. */
const assigned = new Set(['case-mine']);
let candidates: Array<{ id: string; caseId: string | null }> = [];
let listed: any[] = [];
let detail: Record<string, unknown> | null = null;
let sourceCases: string[] = [];
let listWhere: any;
const updateMany = mock(async () => ({ count: 1 }));
const transaction = mock(async () => ({ id: 'merge-1' }));
const audits: Array<Record<string, unknown>> = [];
const record = async (event: Record<string, unknown>) => void audits.push(event);

mock.module('../src/lib/auth.js', () => ({ auth: { api: { getSession: async () => session } } }));
mock.module('../src/lib/db.js', () => ({
  default: {
    case: {
      findUnique: async ({ where }: { where: { id: string } }) => ({ id: where.id, policeStationId: 'ps-1', classification: 'ROUTINE' }),
      findMany: async () => [...assigned].map((id) => ({ id })),
    },
    caseAssignment: {
      findFirst: async ({ where }: { where: { caseId: string } }) => (assigned.has(where.caseId) ? { role: 'OWNER' } : null),
      findMany: async () => [...assigned].map((caseId) => ({ caseId })),
    },
    breakGlassGrant: { findFirst: async () => null, findMany: async () => [] },
    entityResolutionCandidate: {
      findUnique: async () => detail ?? { id: 'cand-1', caseId: 'case-mine', status: 'PENDING', sourcePersonId: 'p-src', candidatePersonId: 'p-dst' },
      findMany: async ({ where }: { where: any }) => (where.id?.in ? candidates : ((listWhere = where), listed)),
      count: async () => listed.length,
      updateMany,
    },
    personCase: {
      findMany: async ({ where }: { where: any }) =>
        where.sensitivity ? [] : sourceCases.map((caseId) => ({ caseId })),
    },
    coOccurrence: { findMany: async () => [] },
    physicalProximity: { findMany: async () => [] },
    personMerge: { findUnique: async () => null },
    personUnmaskLog: { findMany: async () => [] },
    $transaction: transaction,
  },
}));
mock.module('../src/audit/audit.service.js', () => ({ audit: { record, recordRead: record }, logAuditAction: record }));
mock.module('../src/ledger/ledger-client.service.js', () => ({ anchorOnLedger: async () => ({}) }));

const { serve } = await import('./helpers/http.js');
const { entityResolutionRouter } = await import('../src/routes/entity-resolution.routes.js');
const server = serve([['/api/entity-resolution', entityResolutionRouter]]);
afterAll(() => server.close());

const call = (path: string, body?: unknown) =>
  fetch(`${server.url}/api/entity-resolution${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

beforeEach(() => {
  session = fakeSession({ id: 'insp-1', role: 'INSPECTOR', policeStationId: 'ps-1' });
  candidates = [];
  listed = [];
  detail = null;
  sourceCases = [];
  audits.length = 0;
  updateMany.mockClear();
  transaction.mockClear();
});

describe('merge review authorisation', () => {
  it('bulk reject changes nothing when one candidate belongs to another case', async () => {
    candidates = [{ id: 'a', caseId: 'case-mine' }, { id: 'b', caseId: 'case-other' }];
    const res = await call('/candidates/bulk-reject', { ids: ['a', 'b'] });
    expect(res.status).toBe(403);
    expect(updateMany).not.toHaveBeenCalled();
    expect(audits.some((e) => e.outcome === 'DENIED' && e.caseId === 'case-other')).toBe(true);
  });

  it('bulk reject refuses an id it cannot tie to a case', async () => {
    candidates = [{ id: 'a', caseId: 'case-mine' }];
    const res = await call('/candidates/bulk-reject', { ids: ['a', 'ghost'] });
    expect(res.status).toBe(404);
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('bulk reject works for the caller\'s own case', async () => {
    candidates = [{ id: 'a', caseId: 'case-mine' }];
    const res = await call('/candidates/bulk-reject', { ids: ['a'] });
    expect(res.status).toBe(200);
    expect(updateMany).toHaveBeenCalledTimes(1);
  });

  it('confirm refuses a merge that would rewrite records in a case the caller cannot reach', async () => {
    sourceCases = ['case-mine', 'case-other'];
    const res = await call('/candidates/cand-1/confirm', {});
    expect(res.status).toBe(403);
    expect(transaction).not.toHaveBeenCalled();
  });

  it('undo is not open to an inspector', async () => {
    const res = await call('/merges/m1/undo', {});
    expect(res.status).toBe(403);
  });

  it('the list can be narrowed to one case and withholds a minor\'s name', async () => {
    const person = (id: string, isMinor: boolean) => ({ id, fullName: `Name ${id}`, aliases: ['x'], dateOfBirth: null, isMinor });
    listed = [{
      id: 'cand-1', caseId: 'case-mine', sourcePersonId: 'p-src', candidatePersonId: 'p-dst',
      sourcePerson: person('p-src', true), candidatePerson: person('p-dst', false), explanation: { matched: 'Name p-src' },
    }];
    const res = await call('/candidates?caseId=case-mine');
    expect(res.status).toBe(200);
    expect(listWhere.caseId).toBe('case-mine');
    const text = await res.text();
    expect(text).not.toContain('Name p-src');
    // The two are a pair because their names are nearly the same, so the other name would tell the hidden one.
    expect(text).not.toContain('Name p-dst');

    listed = [{ ...listed[0], sourcePerson: person('p-src', false) }];
    expect(await (await call('/candidates?caseId=case-mine')).text()).toContain('Name p-dst');
  });

  it('gives no phones, accounts, plates or faces of a protected person', async () => {
    const person = (id: string, isMinor: boolean) => ({
      id, fullName: `Name ${id}`, aliases: [], isMinor,
      caseLinks: [{ caseId: 'case-mine' }],
      faceEmbeddings: [{ evidenceFileId: `photo-${id}`, evidenceFile: { caseId: 'case-mine' } }],
      ownershipClaims: [{
        phone: { number: `phone-${id}` }, bankAccount: { accountNumber: `account-${id}` },
        vehicle: { plateNumber: `plate-${id}` }, sourceEvidence: { caseId: 'case-mine' },
      }],
    });
    detail = {
      id: 'cand-1', caseId: 'case-mine', sourcePersonId: 'p-src', candidatePersonId: 'p-dst',
      sourcePerson: person('p-src', true), candidatePerson: person('p-dst', false),
    };
    const res = await call('/candidates/cand-1');
    expect(res.status).toBe(200);
    const text = await res.text();
    for (const hidden of ['phone-p-src', 'account-p-src', 'plate-p-src', 'photo-p-src', 'Name p-dst', 'phone-p-dst']) expect(text).not.toContain(hidden);
    // The screen still gets both lists for the hidden side.
    expect(JSON.parse(text).data.sourcePerson).toMatchObject({ ownershipClaims: [], faceEmbeddings: [], isRedacted: true });
  });
});
