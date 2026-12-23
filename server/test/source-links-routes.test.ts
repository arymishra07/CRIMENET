/** Links between files over HTTP: who may see, add and decide, and what stays when the graph is away. */
import { afterAll, beforeEach, describe, expect, it, mock } from 'bun:test';
import { fakeGraph } from './helpers/fake-graph.js';
import { fakeSession, serve } from './helpers/http.js';

const day = new Date('2026-06-01T06:00:00Z');
const file = (id: string, caseId: string, originalFileName: string, hour: number) => ({
  id, caseId, originalFileName, uploadedAt: new Date(day.getTime() + hour * 3_600_000), isTripwire: id === 'decoy',
  scanStatus: id === 'unscanned' ? 'PENDING_SCAN' : 'CLEAN', processingStatus: 'COMPLETED', processingError: null, detectedMimeType: 'application/pdf', sourceType: null, firStanding: 'SAID_NOT_FIR',
});
const files = [
  file('original', 'case-1', 'invoice.pdf', 0), file('copy', 'case-1', 'invoice of Asha Verma.pdf', 1), file('theirs', 'case-2', 'secret.pdf', 0),
  file('decoy', 'case-1', 'decoy.pdf', 0), file('unscanned', 'case-1', 'new.pdf', 2),
];
const fileOf = (id: string) => files.find((row) => row.id === id)!;
type Review = { sequence: number; decision: string; reason: string; createdAt: Date; reviewer: { id: string; name: string }; relationshipId: string };
interface Link { id: string; caseId: string; kind: string; fromVersionId: string; toVersionId: string; detail: unknown }

let links: Link[] = [];
let reviews: Review[] = [];
let queued: unknown[] = [];
let queueFails = false;
let compared: string[] = [];
let protectedPeople: unknown[] = [];
let session = fakeSession({ id: 'officer-1', role: 'INSPECTOR', policeStationId: 'ps-1' });
let assignments: Array<{ caseId: string; role: string }> = [];
let emergency = false;
const audited: Array<Record<string, any>> = [];
const runs: any[] = [];
const graph = fakeGraph();

const record = async (event: Record<string, any>) => void audited.push(event);
const versionOf = (id: string) => ({ evidenceFile: fileOf(id) });
const shown = (link: Link) => ({
  ...link, from: versionOf(link.fromVersionId), to: versionOf(link.toVersionId),
  run: { topic: 't', version: 1, startedBy: runs.length ? { id: 'officer-1', name: 'First Officer' } : null, finishedAt: day },
  reviews: reviews.filter((review) => review.relationshipId === link.id),
});
const db = {
  case: { findUnique: async ({ where }: any) => ({ id: where.id, policeStationId: 'ps-2', classification: 'ROUTINE' }) },
  caseAssignment: { findFirst: async ({ where }: any) => assignments.find((row) => row.caseId === where.caseId) ?? null },
  breakGlassGrant: { findFirst: async () => (emergency ? { id: 'bg-1', expiresAt: new Date(Date.now() + 60_000) } : null) },
  personCase: { findMany: async () => protectedPeople },
  ownership: { findMany: async () => [] },
  personNameReading: { findMany: async () => [] },
  evidenceFile: {
    findMany: async ({ where }: any) => files.filter((row) => row.caseId === where.caseId && !row.isTripwire && (!where.id || where.id.in.includes(row.id))),
  },
  evidencePage: { findMany: async () => [] },
  checkRun: { findMany: async () => compared.map((id) => ({ topic: `copies:${id}` })) },
  sourceRelationship: {
    findUnique: async ({ where }: any) => {
      const key = where.fromVersionId_toVersionId_kind;
      const found = links.find((link) => (key ? link.fromVersionId === key.fromVersionId && link.toVersionId === key.toVersionId && link.kind === key.kind : link.id === where.id));
      return found ? shown(found) : null;
    },
    findMany: async ({ where }: any) => links.filter((link) => link.caseId === where.caseId).map(shown),
  },
  reviewEvent: {
    count: async ({ where }: any) => reviews.filter((review) => review.relationshipId === where.relationshipId).length,
    createMany: async ({ data: [row] }: any) => {
      if (reviews.some((review) => review.relationshipId === row.relationshipId && review.sequence === row.sequence)) return { count: 0 };
      reviews.push({ ...row, createdAt: day, reviewer: { id: row.reviewerId, name: `Officer ${row.reviewerId}` } });
      return { count: 1 };
    },
  },
  outboxEvent: { create: async ({ data }: any) => { if (queueFails) throw new Error('queue'); queued.push(data); } },
  // Everything or nothing, as in the database.
  $transaction: async (work: (tx: unknown) => Promise<unknown>) => {
    const before = [...reviews];
    try { return await work(db); } catch (error) { reviews = before; throw error; }
  },
};
mock.module('../src/lib/auth.js', () => ({ auth: { api: { getSession: async () => session } } }));
mock.module('../src/audit/audit.service.js', () => ({ audit: { record, recordRead: record }, logAuditAction: record }));
mock.module('../src/lib/db.js', () => ({ default: db }));
mock.module('../src/graph/neo4j.client.js', () => ({ default: graph.driver }));
mock.module('../src/provenance/check-run.service.js', () => ({
  currentRun: async () => null,
  recordRun: async (run: any, result: any) => {
    runs.push(run);
    for (const link of result.relationships) links.push({ id: `made-${links.length}`, caseId: run.caseId, detail: null, ...link });
    return { id: 'run', version: 1, replayed: false };
  },
}));

const { sourceLinkRouter } = await import('../src/routes/source-link.routes.js');
const server = serve([['/api', sourceLinkRouter]]);
afterAll(() => server.close());

async function call(path: string, body?: unknown) {
  const res = await fetch(`${server.url}/api${path}`, body === undefined
    ? {}
    : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, body: (await res.json()) as any };
}
const as = (role: string, id = 'officer-1') => (session = fakeSession({ id, role, policeStationId: 'ps-1' }));
const LIST = '/cases/case-1/source-links';
const decide = (decision: string, expectedReviews: number, extra: object = {}, path = `${LIST}/link-1/reviews`) =>
  call(path, { decision, reason: 'Same stamp on both', expectedReviews, ...extra });

beforeEach(() => {
  as('INSPECTOR');
  assignments = [{ caseId: 'case-1', role: 'OWNER' }];
  [emergency, queueFails, graph.state.down] = [false, false, false];
  links = [{ id: 'link-1', caseId: 'case-1', kind: 'DUPLICATE_OF', fromVersionId: 'copy', toVersionId: 'original', detail: { how: 'TEXT', same: false, onlyInFrom: ['25,000'], onlyInTo: ['85,000'] } }];
  [reviews, queued, compared, protectedPeople] = [[], [], ['copy', 'original'], []];
  [audited, runs].forEach((list) => (list.length = 0));
  graph.edges.clear();
});

describe('the list', () => {
  it('gives both files, the state, why it was proposed and which files were not compared', async () => {
    const { status, body } = await call(LIST);
    expect(status).toBe(200);
    expect(body.data).toEqual({
      links: [{
        id: 'link-1', kind: 'DUPLICATE_OF', state: 'CANDIDATE',
        from: { id: 'copy', fileName: 'invoice of Asha Verma.pdf', kind: 'EVIDENCE', uploadedAt: expect.any(String) },
        to: { id: 'original', fileName: 'invoice.pdf', kind: 'EVIDENCE', uploadedAt: expect.any(String) },
        proposed: { by: null, at: day.toISOString(), reason: null, likeness: { how: 'TEXT', same: false, onlyInFrom: ['25,000'], onlyInTo: ['85,000'] } },
        reviews: [],
      }],
      notCompared: [{ id: 'unscanned', fileName: 'new.pdf' }],
      graph: 'UP_TO_DATE',
    });
    expect(audited).toContainEqual(expect.objectContaining({ action: 'READ', caseId: 'case-1', outcome: 'SUCCESS' }));
  });

  it('follows the newest decision and keeps every earlier one', async () => {
    await decide('ACCEPTED', 0);
    await decide('DISMISSED', 1, { reason: 'Two different stamps' });
    const [link] = (await call(LIST)).body.data.links;
    expect(link.state).toBe('DISMISSED');
    expect(link.reviews.map((review: any) => [review.sequence, review.decision, review.reason])).toEqual([[1, 'ACCEPTED', 'Same stamp on both'], [2, 'DISMISSED', 'Two different stamps']]);
    await decide('NEEDS_MORE', 2);
    expect((await call(LIST)).body.data.links[0].state).toBe('CANDIDATE');
  });

  it('stays complete when the graph is away, and says the graph is not up to date', async () => {
    graph.state.down = true;
    expect((await decide('ACCEPTED', 0)).status).toBe(201);
    const { status, body } = await call(LIST);
    expect(status).toBe(200);
    expect(body.data).toMatchObject({ graph: 'NOT_UP_TO_DATE', links: [{ id: 'link-1', state: 'ACCEPTED' }] });
  });

  it('takes a protected person out of file names and reasons', async () => {
    protectedPeople = [{
      id: 'pc-1', personId: 'p-1', role: 'VICTIM', sensitivity: 'VICTIM_SEXUAL_OFFENCE',
      person: { fullName: 'Asha Verma', aliases: [], isMinor: false, identitySource: null, caseLinks: [] },
    }];
    await decide('ACCEPTED', 0, { reason: 'Both name Asha' });
    const text = JSON.stringify((await call(LIST)).body);
    expect(text).toContain('[Protected person 1]');
    expect(text).not.toContain('Asha');
  });

  it('is for people who may read the evidence of this case', async () => {
    expect((await call('/cases/case-2/source-links')).status).toBe(403);
    as('ADMIN');
    expect((await call(LIST)).status).toBe(403);
  });
});

describe('a decision', () => {
  it('is stored with officer and reason, asks for the graph to be rebuilt, and is audited without the reason', async () => {
    const { status, body } = await decide('ACCEPTED', 0, { reviewerId: 'somebody-else', caseId: 'case-2' });
    expect(status).toBe(201);
    expect(reviews).toMatchObject([{ relationshipId: 'link-1', caseId: 'case-1', decision: 'ACCEPTED', reviewerId: 'officer-1', sequence: 1 }]);
    expect(queued).toEqual([{ topic: 'graph.project', payload: { caseId: 'case-1' } }]);
    expect(audited.find((event) => event.metadata?.change === 'review')).toMatchObject({
      action: 'WRITE', userId: 'officer-1', caseId: 'case-1', resourceType: 'relationship', resourceId: 'link-1', metadata: { reviewEventId: body.data.id },
    });
    expect(JSON.stringify(audited)).not.toContain('Same stamp');
  });

  it('is not kept without its request to rebuild the graph', async () => {
    queueFails = true;
    expect((await decide('ACCEPTED', 0)).status).toBe(500);
    expect(reviews).toEqual([]);
  });

  it('is refused for the second of two officers who decide at once', async () => {
    const answers = await Promise.all([decide('ACCEPTED', 0), decide('DISMISSED', 0)]);
    expect(answers.map(({ status }) => status).sort()).toEqual([201, 409]);
    expect(reviews).toHaveLength(1);
    expect((await decide('DISMISSED', 0)).status).toBe(409);
    expect((await decide('DISMISSED', 1)).status).toBe(201);
  });

  it('needs a reason and a known decision', async () => {
    for (const wrong of [{ reason: '  ' }, { reason: undefined }, { decision: 'FORGED' }, { expectedReviews: undefined }]) {
      expect((await decide('ACCEPTED', 0, wrong)).status).toBe(400);
    }
    expect(reviews).toEqual([]);
  });

  it('on a link of another case is not found, also for somebody who works on both cases', async () => {
    assignments = [{ caseId: 'case-1', role: 'OWNER' }, { caseId: 'case-2', role: 'OWNER' }];
    expect((await decide('ACCEPTED', 0, {}, '/cases/case-2/source-links/link-1/reviews')).status).toBe(404);
    expect((await decide('ACCEPTED', 0, {}, '/cases/case-1/source-links/nothing/reviews')).status).toBe(404);
    expect(reviews).toEqual([]);
  });

  it('and a new link are for officers who may change the case', async () => {
    const refused = async () => {
      expect((await decide('ACCEPTED', 0)).status).toBe(403);
      expect((await call(LIST, { fromFileId: 'copy', toFileId: 'original', kind: 'CITES', reason: 'Named in line 3' })).status).toBe(403);
    };
    assignments = [{ caseId: 'case-1', role: 'VIEWER' }];
    await refused();
    [assignments, emergency] = [[], true];
    await refused();
    [assignments, emergency] = [[{ caseId: 'case-2', role: 'OWNER' }], false];
    await refused();
    assignments = [{ caseId: 'case-1', role: 'OWNER' }];
    as('ANALYST');
    await refused();
    expect([reviews, runs]).toEqual([[], []]);
  });
});

describe('a link added by an officer', () => {
  const add = (body: object) => call(LIST, { fromFileId: 'original', toFileId: 'copy', kind: 'CONTRADICTS', reason: 'The totals differ', ...body });

  it('is a candidate until it is accepted, and is kept once in one direction where there is none', async () => {
    expect((await add({})).status).toBe(201);
    expect(links[1]).toMatchObject({ kind: 'CONTRADICTS', fromVersionId: 'copy', toVersionId: 'original', detail: { reason: 'The totals differ' } });
    expect(runs[0]).toMatchObject({ caseId: 'case-1', startedById: 'officer-1', evidenceVersionIds: ['copy', 'original'] });
    expect((await call(LIST)).body.data.links[1]).toMatchObject({ state: 'CANDIDATE', proposed: { by: { name: 'First Officer' }, reason: 'The totals differ', likeness: null } });
    const again = await add({ fromFileId: 'copy', toFileId: 'original' });
    expect([again.status, again.body.data.id, links.length]).toEqual([200, links[1]!.id, 2]);
  });

  it('keeps its direction where that says something', async () => {
    await add({ kind: 'CITES' });
    expect(links[1]).toMatchObject({ fromVersionId: 'original', toVersionId: 'copy' });
  });

  it('names two files of this case that may be opened', async () => {
    for (const toFileId of ['theirs', 'nothing', 'decoy']) expect((await add({ toFileId })).status).toBe(404);
    expect((await add({ toFileId: 'unscanned' })).status).toBe(409);
    expect((await add({ toFileId: 'original' })).status).toBe(400);
    expect((await add({ reason: ' ' })).status).toBe(400);
    expect((await add({ kind: 'SAME_AUTHOR' })).status).toBe(400);
    expect(runs).toEqual([]);
  });
});
