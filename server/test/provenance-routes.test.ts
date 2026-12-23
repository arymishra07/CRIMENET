/** Claims and findings over HTTP: who may read and decide, and what an answer never gives away. */
import { afterAll, beforeEach, describe, expect, it, mock } from 'bun:test';
import { fakeSession, serve } from './helpers/http.js';

const day = new Date('2026-01-01T00:00:00Z');
const run = {
  id: 'run-1', topic: 'read:file-1', version: 1, method: 'text-layer', methodVersion: '1', policyVersion: null, startedById: null, finishedAt: day,
};
const none = { unit: null, language: null, timeFrom: null, timeTo: null, timeZone: null };
const observation = {
  ...none, id: 'obs-1', evidenceVersionId: 'file-1', kind: 'complainant', rawValue: 'Asha Verma', normalizedValue: 'Asha Verma', language: 'hi',
  place: { kind: 'page', page: 2, rect: null }, run,
};
const { language: _, ...noneOfClaim } = none;
const claim = {
  ...noneOfClaim, id: 'claim-1', caseId: 'case-1', kind: 'complainant', scope: { fir: '12/2026' }, normalizedValue: 'Asha Verma', run,
  observations: [{ observation }],
};
const finding = {
  id: 'finding-1', caseId: 'case-1', ruleId: 'TXT-01', outcome: 'INCONCLUSIVE', scope: {}, detail: { note: 'Asha Verma is named twice' }, run,
  sources: [{ role: 'SUBJECT', claim, observation: null }], reviews: [],
};

let session = fakeSession({ id: 'officer-1', role: 'INSPECTOR', policeStationId: 'ps-1' });
let assignment: { caseId: string; role: string } | null = null;
let emergency = false;
let protectedPeople: unknown[] = [];
let reviews: Array<Record<string, unknown>> = [];
let queries: Array<Record<string, any>> = [];
const audited: Array<Record<string, any>> = [];
const record = async (event: Record<string, any>) => void audited.push(event);

const one = (row: { id: string }) => async ({ where }: any) => (where.id === row.id ? row : null);
const page = (row: unknown) => async (query: any) => (queries.push(query), [row]);
mock.module('../src/lib/auth.js', () => ({ auth: { api: { getSession: async () => session } } }));
mock.module('../src/audit/audit.service.js', () => ({ audit: { record, recordRead: record }, logAuditAction: record }));
mock.module('../src/lib/db.js', () => ({
  default: {
    case: { findUnique: async ({ where }: any) => ({ id: where.id, policeStationId: 'ps-2', classification: 'ROUTINE' }) },
    caseAssignment: { findFirst: async ({ where }: any) => (assignment?.caseId === where.caseId ? assignment : null) },
    breakGlassGrant: { findFirst: async () => (emergency ? { id: 'bg-1', expiresAt: new Date(Date.now() + 60_000) } : null) },
    claim: { findUnique: one({ ...claim, reviews: [] } as any), findMany: page({ ...claim, reviews: [] }), count: async () => 1 },
    finding: { findUnique: one(finding), findUniqueOrThrow: one(finding), findMany: page(finding), count: async () => 1 },
    checkRun: { findMany: async ({ where }: any) => (where.status === 'ERROR' || where.method ? [] : [run]), findFirst: async () => null, groupBy: async () => [] },
    evidenceVersion: { findMany: async () => [{ id: 'file-1', documentId: 'file-1', version: 1, sha256: 'abc' }] },
    sourceRelationship: { findMany: async () => [] },
    evidenceFile: { findMany: async ({ where }: any) => (where.id ? [{ id: 'file-1', detectedMimeType: 'application/pdf', processingStatus: 'COMPLETED', sourceType: null, firStanding: 'SAID_NOT_FIR' }] : []) },
    reviewEvent: {
      count: async () => reviews.length,
      createMany: async ({ data }: any) => (reviews.push(...data), { count: data.length }),
    },
    personCase: { findMany: async () => protectedPeople },
    ownership: { findMany: async () => [] },
    personNameReading: { findMany: async () => [] },
  },
}));

const { provenanceRouter } = await import('../src/routes/provenance.routes.js');
const server = serve([['/api', provenanceRouter]]);
afterAll(() => server.close());

async function call(path: string, body?: unknown) {
  const res = await fetch(`${server.url}/api${path}`, body === undefined
    ? {}
    : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, body: (await res.json()) as any };
}
const decision = { decision: 'DISMISSED', reason: 'The stamp covers the first digit', expectedReviews: 0 };
const as = (role: string) => (session = fakeSession({ id: 'officer-1', role, policeStationId: 'ps-1' }));

beforeEach(() => {
  as('INSPECTOR');
  assignment = { caseId: 'case-1', role: 'OWNER' };
  emergency = false;
  protectedPeople = [];
  reviews = [];
  queries = [];
  audited.length = 0;
});

describe('reading', () => {
  it('gives a finding with its source, the place in the file and the state of its run', async () => {
    const { status, body } = await call('/findings/finding-1');
    expect(status).toBe(200);
    expect(body.data).toMatchObject({ outcome: 'INCONCLUSIVE', run: { replaced: false }, sourcesReplaced: false, sourceFamilyCount: 1 });
    expect(body.data.sources[0].claim.observations[0]).toMatchObject({
      evidenceFileId: 'file-1', documentVersion: 1, sourceFamily: 'file-1',
      locator: { evidenceFileId: 'file-1', sha256: 'abc', kind: 'page', page: 2, rect: null },
    });
    expect(audited).toContainEqual(expect.objectContaining({ action: 'READ', caseId: 'case-1', outcome: 'SUCCESS' }));
  });

  it('is decided by the case the record is stored under, not by one the caller names', async () => {
    assignment = { caseId: 'case-2', role: 'OWNER' };
    for (const path of ['/claims/claim-1?caseId=case-2', '/findings/finding-1?caseId=case-2', '/cases/case-1/claims', '/cases/case-1/findings']) {
      expect(`${path} ${(await call(path)).status}`).toBe(`${path} 403`);
    }
  });

  it('answers 404 for a record that is not there', async () => {
    expect((await call('/claims/nothing')).status).toBe(404);
    expect((await call('/findings/nothing/reviews', decision)).status).toBe(404);
  });

  it('is closed to administrators and to the audit role', async () => {
    for (const role of ['ADMIN', 'AUDIT_LOGGER']) {
      as(role);
      expect((await call('/findings/finding-1')).status).toBe(403);
    }
  });

  it('asks only for the case in the path, and only for what counts now', async () => {
    expect((await call('/cases/case-1/findings?outcome=INCONCLUSIVE')).body.data).toMatchObject({ total: 1, page: 1, failedChecks: [] });
    expect(queries[0]!.where).toEqual({ caseId: 'case-1', outcome: 'INCONCLUSIVE', run: { method: { not: 'contest-recheck' } }, runId: { in: ['run-1'] } });
    await call('/cases/case-1/findings?method=exact-amounts');
    expect(queries[1]!.where).toEqual({ caseId: 'case-1', run: { method: 'exact-amounts' }, runId: { in: ['run-1'] } });
    await call('/cases/case-1/claims?includeReplaced=true');
    expect(queries[2]!.where).toEqual({ caseId: 'case-1', kind: undefined });
    expect((await call('/cases/case-1/findings?outcome=GUILTY')).status).toBe(400);
  });

  it('takes a protected person out of every value', async () => {
    protectedPeople = [{
      id: 'pc-1', personId: 'p-1', role: 'VICTIM', sensitivity: 'VICTIM_SEXUAL_OFFENCE',
      person: { fullName: 'Asha Verma', aliases: [], isMinor: false, identitySource: null, caseLinks: [] },
    }];
    for (const path of ['/claims/claim-1', '/findings/finding-1', '/cases/case-1/claims', '/cases/case-1/findings']) {
      const text = JSON.stringify((await call(path)).body);
      expect(text).toContain('[Protected person 1]');
      expect(text).not.toContain('Asha');
    }
  });
});

describe('deciding', () => {
  it('stores the decision, the reason and the officer, and audits it without the reason', async () => {
    const { status, body } = await call('/findings/finding-1/reviews', { ...decision, caseId: 'case-2', reviewerId: 'somebody-else' });
    expect(status).toBe(201);
    expect(body.data.sequence).toBe(1);
    expect(reviews).toEqual([{
      id: body.data.id, sequence: 1, caseId: 'case-1', findingId: 'finding-1', decision: 'DISMISSED', reason: decision.reason, reviewerId: 'officer-1',
    }]);
    const entry = audited.find((event) => event.metadata?.change === 'review');
    expect(entry).toMatchObject({ action: 'WRITE', userId: 'officer-1', caseId: 'case-1', resourceType: 'finding', resourceId: 'finding-1' });
    expect(JSON.stringify(audited)).not.toContain(decision.reason);
  });

  it('works for a claim', async () => {
    expect((await call('/claims/claim-1/reviews', { ...decision, decision: 'ACCEPTED' })).status).toBe(201);
    expect(reviews[0]).toMatchObject({ claimId: 'claim-1', decision: 'ACCEPTED' });
  });

  it('needs a reason, a known decision and what the officer had read', async () => {
    for (const wrong of [{ reason: '   ' }, { reason: undefined }, { decision: 'GUILTY' }, { expectedReviews: undefined }]) {
      expect((await call('/findings/finding-1/reviews', { ...decision, ...wrong })).status).toBe(400);
    }
    expect(reviews).toEqual([]);
  });

  it('is refused when somebody else has decided since', async () => {
    reviews = [{ id: 'r-1', sequence: 1 }];
    expect((await call('/findings/finding-1/reviews', decision)).status).toBe(409);
    expect(reviews).toHaveLength(1);
  });

  it('is for officers who may change the case, not for those who may only look', async () => {
    const refusedAs = async (setUp: () => void) => {
      setUp();
      expect((await call('/findings/finding-1/reviews', decision)).status).toBe(403);
    };
    await refusedAs(() => (assignment = { caseId: 'case-1', role: 'VIEWER' }));
    await refusedAs(() => ([assignment, emergency] = [null, true]));
    await refusedAs(() => ((emergency = false), (assignment = { caseId: 'case-2', role: 'OWNER' })));
    for (const role of ['ANALYST', 'FORENSIC_EXPERT']) {
      await refusedAs(() => (as(role), (assignment = { caseId: 'case-1', role: 'OWNER' })));
    }
    expect(reviews).toEqual([]);
  });
});
