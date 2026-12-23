/** Needs a Postgres with the migrations applied: set PGVECTOR_TEST_URL. Its own rows are removed at the end. */
import { afterAll, beforeAll, beforeEach, describe, expect, it, mock } from 'bun:test';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../src/generated/prisma/client.js';
import { fakeGraph } from '../helpers/fake-graph.js';

const url = Bun.env.PGVECTOR_TEST_URL;

if (!url) {
  describe.skip('Links between files (set PGVECTOR_TEST_URL)', () => {
    it('runs against a real Postgres', () => {});
  });
} else {
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
  const graph = fakeGraph();
  const audited: Array<Record<string, unknown>> = [];
  const record = async (event: Record<string, unknown>) => void audited.push(event);
  const pictures = new Map<string, string | null>();
  mock.module('../../src/lib/db.js', () => ({ default: db }));
  mock.module('../../src/audit/audit.service.js', () => ({ audit: { record, recordRead: record }, logAuditAction: record }));
  mock.module('../../src/graph/neo4j.client.js', () => ({ default: graph.driver }));
  mock.module('../../src/evidence/picture-fingerprint.js', () => ({
    pictureFingerprint: async ({ id }: { id: string }) => {
      if (!pictures.has(id)) throw new Error('The document service gave no usable answer');
      return pictures.get(id);
    },
  }));

  const { findCopies } = await import('../../src/evidence/find-copies.service.js');
  const { projectCaseGraph } = await import('../../src/graph/graph-projector.service.js');
  const { recordRun } = await import('../../src/provenance/check-run.service.js');
  const { getFinding } = await import('../../src/provenance/provenance-view.service.js');
  const { recordReview } = await import('../../src/provenance/review.service.js');
  const { listSourceLinks, proposeSourceLink } = await import('../../src/provenance/source-link.service.js');

  const tag = `source-links-${Date.now()}`;
  const [caseA, caseB, officer, second] = [`${tag}-a`, `${tag}-b`, `${tag}-officer`, `${tag}-second`];
  /** What a refused call says. (Bun's `expect().rejects` hangs on these.) */
  const statusOf = async (work: () => PromiseLike<unknown>) => {
    try {
      await work();
      return 'accepted';
    } catch (error) {
      return (error as { statusCode?: number }).statusCode ?? (error as Error).message;
    }
  };

  const HEAD = `Delta Paper Works, 14 Mill Road, Rampur 244901. Phone 9000000001. GSTIN 09TEST1234A1Z5. Bank details for payment:
    Test Bank, account 000111222333, IFSC TEST0000001. Goods once sold will not be taken back. Interest is charged after thirty days.
    Subject to the jurisdiction of the courts of the district only. This is a computer invoice.`;
  const invoice = (number: string, facts: string, total: string) => `${HEAD} Tax invoice ${number} ${facts} Total payable Rs ${total} only.`;
  const R17 = 'dated 12/06/2026 for ledger paper of the ruled kind. Quantity 340 reams. Amount before tax 72,034.';
  const REPLY = `From the owner of Delta Paper Works to the station officer. We looked in our own books for the bill you ask about. Our carbon book shows
    a sale on 12/06/2026 with a total of 25,000 rupees, paid by cheque 445566 on 20/06/2026. We never made a bill for a larger sum to this
    school and we do not know who wrote the paper you have. The book can be seen in our office on any working day between ten and five.`;

  let files = 0;
  async function newFile(caseId: string, text: string | null, extra: object = {}): Promise<string> {
    const id = `${tag}-file-${++files}`;
    const day = new Date(Date.UTC(2026, 5, 1, 0, files));
    await db.evidenceFile.create({
      data: {
        id, caseId, originalFileName: `${id}.pdf`, declaredMimeType: 'application/pdf', detectedMimeType: 'application/pdf', sizeBytes: 1,
        sha256Hash: `hash-of-${id}`, sha512Hash: id, storageKey: id, scanStatus: 'CLEAN', processingStatus: 'COMPLETED', firStanding: 'SAID_NOT_FIR', uploadedAt: day, ...extra,
      },
    });
    if (text !== null) {
      await db.caseNarrativeEmbedding.create({
        data: { caseId, evidenceFileId: id, textSnippet: text, chunkIndex: 0, contentHash: id, embeddingModel: 'none', embeddingDim: 1 },
      });
    }
    return id;
  }
  const linksOf = async (caseId = caseA) => (await listSourceLinks(caseId)).links;
  const pairs = async (caseId = caseA) => (await linksOf(caseId)).map((link) => `${link.from.id} ${link.kind} ${link.to.id} ${link.state}`).sort();
  const decide = (id: string, decision: 'ACCEPTED' | 'DISMISSED', expectedReviews: number, reviewerId = officer) =>
    recordReview({ target: 'relationship', id, reviewerId, decision, reason: 'Compared both pages', expectedReviews });
  /** A finding that rests on one value of each of these files. */
  async function findingOn(ids: string[]): Promise<string> {
    const observations = ids.map((evidenceVersionId) => ({
      id: crypto.randomUUID(), evidenceVersionId, kind: 'total', rawValue: '1', normalizedValue: '1', place: null,
    }));
    const id = crypto.randomUUID();
    await recordRun(
      { caseId: caseA, topic: id, method: 'test', methodVersion: '1', evidenceVersionIds: ids, startedAt: new Date(), expectedVersion: 0 },
      { observations, findings: [{ id, ruleId: 'T', outcome: 'INCONCLUSIVE', scope: {}, detail: {}, sources: observations.map((seen) => ({ role: 'CONTEXT', observationId: seen.id })) }] },
    );
    return id;
  }

  async function removeRows() {
    // These tables refuse removal. Only a test database lets its owner switch the triggers off for one transaction.
    await db.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`SET LOCAL session_replication_role = replica`);
      for (const table of ['review_event', 'finding_source', 'finding', 'observation', 'source_relationship', 'check_run_input', 'check_run', 'evidence_version', 'case_narrative_embedding', 'evidence_file']) {
        await tx.$executeRawUnsafe(`DELETE FROM "${table}" WHERE "caseId" IN ($1, $2)`, caseA, caseB);
      }
    });
    for (const caseId of [caseA, caseB]) await db.outboxEvent.deleteMany({ where: { payload: { path: ['caseId'], equals: caseId } } });
  }

  beforeAll(async () => {
    const station = await db.policeStation.create({ data: { name: tag, code: tag, district: 'd', state: 's' } });
    const day = new Date('2026-01-01T00:00:00Z');
    for (const id of [caseA, caseB]) {
      await db.case.create({
        data: { id, firNumber: id, firYear: 2026, policeStationId: station.id, offenseType: 'CHEATING', narrative: 'scenario', occurredAt: day, registeredAt: day },
      });
    }
    for (const id of [officer, second]) await db.user.create({ data: { id, name: id, email: `${id}@example.test` } });
  });
  beforeEach(async () => {
    await removeRows();
    graph.edges.clear();
    graph.state.down = false;
    pictures.clear();
    audited.length = 0;
  });
  afterAll(async () => {
    await removeRows();
    await db.case.deleteMany({ where: { id: { in: [caseA, caseB] } } });
    await db.user.deleteMany({ where: { id: { in: [officer, second] } } });
    await db.policeStation.deleteMany({ where: { code: tag } });
    await db.$disconnect();
  });

  describe('three copies of one invoice and one reply', () => {
    async function scenario() {
      const copies = [await newFile(caseA, invoice('R17', R17, '85,000'))];
      copies.push(await newFile(caseA, invoice('R17', R17, '85,000').toUpperCase()), await newFile(caseA, invoice('R17', R17, '25,000')));
      const reply = await newFile(caseA, REPLY);
      for (const id of [...copies, reply]) await findCopies(caseA, id);
      return { copies: copies as [string, string, string], reply, finding: await findingOn([...copies, reply]) };
    }

    it('are proposed, stay four possible sources until an officer decides, and then count as two', async () => {
      const { copies: [a, b, c], finding } = await scenario();
      expect(await pairs()).toEqual([`${b} DUPLICATE_OF ${a} CANDIDATE`, `${c} DUPLICATE_OF ${a} CANDIDATE`, `${c} DUPLICATE_OF ${b} CANDIDATE`]);
      expect((await getFinding(finding)).sourceCount).toEqual({ files: 4, atMost: 4, independence: 'NOT_KNOWN', undecidedCopies: 3 });

      const all = await linksOf();
      const between = (from: string, to: string) => all.find((link) => link.from.id === from && link.to.id === to)!;
      expect(between(b, a).proposed.likeness).toEqual({ how: 'TEXT', same: true, onlyInFrom: [], onlyInTo: [] });
      expect(between(c, a).proposed.likeness).toEqual({ how: 'TEXT', same: false, onlyInFrom: ['25,000'], onlyInTo: ['85,000'] });
      await decide(between(b, a).id, 'ACCEPTED', 0);
      await decide(between(c, a).id, 'ACCEPTED', 0);
      expect((await getFinding(finding)).sourceCount).toEqual({ files: 4, atMost: 2, independence: 'NOT_KNOWN', undecidedCopies: 0 });

      // Reversed by a later decision; the first one stays readable.
      await decide(between(c, a).id, 'DISMISSED', 1, second);
      expect((await getFinding(finding)).sourceCount).toMatchObject({ atMost: 3, undecidedCopies: 1 });
      expect((await linksOf()).find((link) => link.id === between(c, a).id)!.reviews).toMatchObject([
        { sequence: 1, decision: 'ACCEPTED', reviewer: { id: officer } }, { sequence: 2, decision: 'DISMISSED', reviewer: { id: second } },
      ]);
    });

    it('are proposed once, however often the files are compared', async () => {
      const { copies } = await scenario();
      await decide((await linksOf())[0]!.id, 'DISMISSED', 0);
      const before = await linksOf();
      await Promise.all(copies.map((id) => findCopies(caseA, id)));
      await findCopies(caseA, copies[0]);
      expect(await linksOf()).toEqual(before);
    });
  });

  it('two papers on one form are not proposed, and a dismissed link does not join them', async () => {
    const first = await newFile(caseA, invoice('R17', R17, '85,000'));
    const other = await newFile(caseA, invoice('R31', 'dated 03/07/2026 for brown envelopes in two sizes. Quantity 900 boxes. Amount before tax 11,864.', '14,000'));
    for (const id of [first, other]) await findCopies(caseA, id);
    expect(await linksOf()).toEqual([]);
    const { id } = await proposeSourceLink({ caseId: caseA, officerId: officer, fromFileId: other, toFileId: first, kind: 'DUPLICATE_OF', reason: 'Same letterhead' });
    await decide(id, 'DISMISSED', 0);
    expect((await getFinding(await findingOn([first, other]))).sourceCount).toMatchObject({ files: 2, atMost: 2, independence: 'NOT_KNOWN', undecidedCopies: 0 });
  });

  it('a file that contradicts or cites another stays a source of its own', async () => {
    const [bill, reply] = [await newFile(caseA, null), await newFile(caseA, null)];
    for (const kind of ['CONTRADICTS', 'SUPPORTS', 'CITES'] as const) {
      const { id } = await proposeSourceLink({ caseId: caseA, officerId: officer, fromFileId: reply, toFileId: bill, kind, reason: 'Line 3' });
      await decide(id, 'ACCEPTED', 0);
    }
    expect((await getFinding(await findingOn([bill, reply]))).sourceCount).toMatchObject({ atMost: 2, independence: 'NOT_KNOWN' });
    await projectCaseGraph(caseA);
    expect([...graph.edges.values()].map((edge) => edge.type).sort()).toEqual(['CITES', 'CONTRADICTS', 'SUPPORTS']);
  });

  it('pictures are compared by their fingerprint, and a failed comparison is not taken for "no copy"', async () => {
    const image = { detectedMimeType: 'image/jpeg' };
    const [a, b, c] = [await newFile(caseA, null, image), await newFile(caseA, null, image), await newFile(caseA, null, image)];
    pictures.set(a, 'a5c3'.repeat(16)).set(b, `${'a5c3'.repeat(15)}a5c0`);
    await findCopies(caseA, a);
    await findCopies(caseA, b);
    expect(await statusOf(() => findCopies(caseA, c))).toContain('no usable answer');
    const { links, notCompared } = await listSourceLinks(caseA);
    expect(links).toMatchObject([{ from: { id: b }, to: { id: a }, proposed: { likeness: { how: 'PICTURE' } } }]);
    expect(notCompared.map((file) => file.id)).toEqual([c]);
  });

  it('never leaves its case: the same text and the same bytes elsewhere are not mentioned', async () => {
    const same = { sha256Hash: `shared-${tag}` };
    const here = await newFile(caseA, invoice('R17', R17, '85,000'), same);
    const there = await newFile(caseB, invoice('R17', R17, '85,000'), same);
    await findCopies(caseA, here);
    await findCopies(caseB, there);
    expect([await linksOf(caseA), await linksOf(caseB)]).toEqual([[], []]);
    expect(await statusOf(() => proposeSourceLink({ caseId: caseA, officerId: officer, fromFileId: here, toFileId: there, kind: 'CITES', reason: 'x' }))).toBe(404);
    expect(await statusOf(() => findCopies(caseA, there))).toBe('accepted');
    expect(await db.checkRun.count({ where: { caseId: caseA, inputs: { some: { evidenceVersionId: there } } } })).toBe(0);
  });

  it('leaves out files that may not be opened, decoys, and other versions of the same document', async () => {
    const text = invoice('R17', R17, '85,000');
    const first = await newFile(caseA, text);
    await newFile(caseA, text, { scanStatus: 'QUARANTINED', processingStatus: 'QUARANTINED' });
    await newFile(caseA, text, { isTripwire: true });
    const corrected = await newFile(caseA, text);
    const row = (id: string, version: number) => ({ id, caseId: caseA, sha256: `hash-of-${id}`, documentId: first, version });
    await db.evidenceVersion.createMany({ data: [row(first, 1), row(corrected, 2)] });
    await findCopies(caseA, corrected);
    expect(await linksOf()).toEqual([]);
  });

  it('takes one of two decisions made at once, and asks for the graph in the same step', async () => {
    const [a, b] = [await newFile(caseA, null), await newFile(caseA, null)];
    const { id, created } = await proposeSourceLink({ caseId: caseA, officerId: officer, fromFileId: b, toFileId: a, kind: 'DERIVED_FROM', reason: 'Page 2 of it' });
    expect(created).toBe(true);
    const both = await Promise.all([statusOf(() => decide(id, 'ACCEPTED', 0)), statusOf(() => decide(id, 'DISMISSED', 0, second))]);
    expect(both.map(String).sort()).toEqual(['409', 'accepted']);
    expect(await db.reviewEvent.count({ where: { relationshipId: id } })).toBe(1);
    expect(await db.outboxEvent.count({ where: { topic: 'graph.project', payload: { path: ['caseId'], equals: caseA } } })).toBe(1);
  });

  it('keeps one link when two officers add the same one at once', async () => {
    const [a, b] = [await newFile(caseA, null), await newFile(caseA, null)];
    const add = (officerId: string, fromFileId: string, toFileId: string) =>
      proposeSourceLink({ caseId: caseA, officerId, fromFileId, toFileId, kind: 'CONTRADICTS', reason: 'Two dates' });
    const [one, two] = await Promise.all([add(officer, a, b), add(second, b, a)]);
    expect(one.id).toBe(two.id);
    expect(await linksOf()).toHaveLength(1);
  });

  it('keeps every record while the graph is away, and catches up when it is back', async () => {
    const [a, b] = [await newFile(caseA, null), await newFile(caseA, null)];
    const { id } = await proposeSourceLink({ caseId: caseA, officerId: officer, fromFileId: b, toFileId: a, kind: 'DUPLICATE_OF', reason: 'Same scan' });
    graph.state.down = true;
    await decide(id, 'ACCEPTED', 0);
    expect(await statusOf(() => projectCaseGraph(caseA))).toBe('ServiceUnavailable');
    expect(await listSourceLinks(caseA)).toMatchObject({ graph: 'NOT_UP_TO_DATE', links: [{ id, state: 'ACCEPTED' }] });

    graph.state.down = false;
    await projectCaseGraph(caseA);
    await projectCaseGraph(caseA);
    expect(Object.fromEntries(graph.edges)).toEqual({ [id]: { type: 'DUPLICATE_OF', from: b, to: a, caseId: caseA } });
    expect((await listSourceLinks(caseA)).graph).toBe('UP_TO_DATE');

    await decide(id, 'DISMISSED', 1);
    expect((await listSourceLinks(caseA)).graph).toBe('NOT_UP_TO_DATE');
    await projectCaseGraph(caseA);
    expect(graph.edges.size).toBe(0);
    expect(JSON.stringify(audited)).not.toContain('Same scan');
  });
}
