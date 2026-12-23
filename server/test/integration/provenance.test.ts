/** Needs a Postgres with the migrations applied: set PGVECTOR_TEST_URL. Its own rows are removed at the end. */
import { afterAll, beforeAll, describe, expect, it, mock } from 'bun:test';
import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../src/generated/prisma/client.js';
import { noStore } from '../helpers/working-copies.js';
import type { NewClaim, NewFinding, NewObservation, RunInfo, RunResult } from '../../src/provenance/check-run.service.js';

const url = Bun.env.PGVECTOR_TEST_URL;

if (!url) {
  describe.skip('Claims and their provenance (set PGVECTOR_TEST_URL)', () => {
    it('runs against a real Postgres', () => {});
  });
} else {
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
  const audited: Array<Record<string, unknown>> = [];
  const record = async (event: Record<string, unknown>) => void audited.push(event);
  mock.module('../../src/lib/db.js', () => ({ default: db }));
  mock.module('../../src/audit/audit.service.js', () => ({ audit: { record, recordRead: record }, logAuditAction: record }));

  const stored: string[] = [];
  mock.module('../../src/storage/object-store.js', () => ({
    ...noStore,
    uploadStream: async (key: string, body: Readable) => {
      for await (const _ of body) void _;
      stored.push(key);
    },
  }));

  const { ingest } = await import('../../src/evidence/evidence-intake.service.js');
  const { currentRun, recordFailedRun, recordRun } = await import('../../src/provenance/check-run.service.js');
  const { versionFor } = await import('../../src/provenance/evidence-version.js');
  const { getFinding, listClaims, listFindings } = await import('../../src/provenance/provenance-view.service.js');
  const { recordReview } = await import('../../src/provenance/review.service.js');

  const tag = `provenance-${Date.now()}`;
  const [caseA, caseB, officer] = [`${tag}-a`, `${tag}-b`, `${tag}-officer`];
  const all = { page: 1, pageSize: 50 };
  /** What a refused statement or call says. (Bun's `expect().rejects` hung on these.) */
  const errorOf = async (statement: () => PromiseLike<unknown>): Promise<Error & { code?: string; statusCode?: number }> => {
    try {
      await statement();
    } catch (error) {
      return error as Error;
    }
    throw new Error('It was accepted');
  };
  let files = 0;

  const fileRow = (caseId: string) => {
    const id = `${tag}-file-${++files}`;
    return {
      id, caseId, originalFileName: 'invoice.pdf', declaredMimeType: 'application/pdf', detectedMimeType: 'application/pdf',
      sizeBytes: 1, sha256Hash: `hash-of-${id}`, sha512Hash: id, storageKey: id, scanStatus: 'CLEAN',
      processingStatus: 'COMPLETED' as const, firStanding: 'SAID_NOT_FIR' as const,
    };
  };
  async function newFile(caseId = caseA, newVersionOf?: string): Promise<string> {
    const row = fileRow(caseId);
    await db.$transaction(async (tx) => {
      await tx.evidenceFile.create({ data: { ...row, version: { create: await versionFor(tx, row, newVersionOf) } } });
    });
    return row.id;
  }

  const observation = (evidenceVersionId: string, rawValue = '₹ 85,000'): NewObservation => ({
    id: randomUUID(), evidenceVersionId, kind: 'invoice_total', rawValue, normalizedValue: rawValue.replace(/\D/g, ''),
    unit: 'INR', language: 'hi', place: { kind: 'page', page: 4, rect: [300, 90, 385, 102] },
  });
  const claim = (observationId: string, normalizedValue = '85000'): NewClaim => ({
    id: randomUUID(), kind: 'invoice_total', scope: { issuer: 'S-1', reference: 'R17', revision: '2' }, normalizedValue,
    unit: 'INR', observationIds: [observationId],
  });
  const run = (evidenceVersionIds: string[], extra: Partial<RunInfo> = {}) => ({
    caseId: caseA, topic: `read:${evidenceVersionIds[0]}`, method: 'text-layer', methodVersion: '1', evidenceVersionIds,
    startedAt: new Date(), expectedVersion: 0, ...extra,
  });
  /** One claim read from one file. */
  async function readFile(fileId: string, value = '₹ 85,000', extra: Partial<RunInfo> & { expectedVersion?: number } = {}) {
    const seen = observation(fileId, value);
    const said = claim(seen.id, seen.normalizedValue!);
    return { seen, said, run: await recordRun(run([fileId], extra), { observations: [seen], claims: [said] }) };
  }
  const finding = (subject: string, against: string): NewFinding => ({
    id: randomUUID(), ruleId: 'AMT-02', outcome: 'CONTRADICTED', scope: { reference: 'R17', revision: '2' },
    detail: { difference: '60000', unit: 'INR' },
    sources: [{ role: 'SUBJECT', claimId: subject }, { role: 'CONTRADICTS', claimId: against }],
  });
  const compare = (topic: string, found: NewFinding, extra: Partial<RunInfo> & { expectedVersion?: number } = {}) =>
    recordRun(run([], { topic, method: 'exact-amount', ...extra }), { findings: [found] });

  beforeAll(async () => {
    const station = await db.policeStation.create({ data: { name: tag, code: tag, district: 'd', state: 's' } });
    const day = new Date('2026-01-01T00:00:00Z');
    for (const id of [caseA, caseB]) {
      await db.case.create({
        data: { id, firNumber: id, firYear: 2026, policeStationId: station.id, offenseType: 'CHEATING', narrative: 'scenario', occurredAt: day, registeredAt: day },
      });
    }
    await db.user.create({ data: { id: officer, name: 'Test Officer', email: `${tag}@example.test` } });
  });

  afterAll(async () => {
    // These tables refuse removal. Only a test database lets its owner switch the triggers off for one transaction.
    await db.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`SET LOCAL session_replication_role = replica`);
      for (const table of [
        'review_event', 'finding_source', 'finding', 'claim_observation', 'claim', 'observation', 'source_relationship',
        'check_run_input', 'check_run', 'evidence_version', 'evidence_file',
      ]) {
        await tx.$executeRawUnsafe(`DELETE FROM "${table}" WHERE "caseId" IN ($1, $2)`, caseA, caseB);
      }
    });
    await db.outboxEvent.deleteMany({ where: { payload: { path: ['caseId'], equals: caseA } } });
    await db.case.deleteMany({ where: { id: { in: [caseA, caseB] } } });
    await db.user.deleteMany({ where: { id: officer } });
    await db.policeStation.deleteMany({ where: { code: tag } });
    await db.$disconnect();
  });

  describe('replay', () => {
    it('gives the first record back and writes nothing twice, one after the other or at once', async () => {
      const file = await newFile();
      const first = await readFile(file);
      const again = await readFile(file);
      expect(first.run).toMatchObject({ version: 1, replayed: false });
      expect(again.run).toEqual({ id: first.run.id, version: 1, replayed: true });

      const other = await newFile();
      const together = await Promise.all([1, 2, 3, 4].map(() => readFile(other)));
      expect(new Set(together.map((r) => r.run.id)).size).toBe(1);
      expect(together.filter((r) => !r.run.replayed)).toHaveLength(1);
      expect(await db.observation.count({ where: { evidenceVersionId: { in: [file, other] } } })).toBe(2);
      expect(await db.claim.count({ where: { runId: together[0]!.run.id } })).toBe(1);
    });

    it('does not let a late repeat of an old run replace the newer one', async () => {
      const file = await newFile();
      const old = await readFile(file, '₹ 35,000');
      const better = await readFile(file, '₹ 85,000', { methodVersion: '2', expectedVersion: 1 });
      expect((await readFile(file, '₹ 35,000')).run).toEqual({ id: old.run.id, version: 1, replayed: true });
      expect(await currentRun(caseA, `read:${file}`)).toEqual({ id: better.run.id, version: 2 });
    });
  });

  describe('a newer run', () => {
    it('replaces the result, keeps the old one readable and marks what rested on it', async () => {
      const [invoice, reply] = [await newFile(), await newFile()];
      const misread = await readFile(invoice, '₹ 35,000');
      const supplier = await readFile(reply, '₹ 25,000');
      const found = finding(misread.said.id, supplier.said.id);
      await compare(`compare:${invoice}`, found);
      expect(await getFinding(found.id)).toMatchObject({ outcome: 'CONTRADICTED', run: { replaced: false }, sourcesReplaced: false });

      const reread = await readFile(invoice, '₹ 85,000', { methodVersion: '2', expectedVersion: 1 });
      expect(await getFinding(found.id)).toMatchObject({ run: { replaced: false }, sourcesReplaced: true });

      const corrected = finding(reread.said.id, supplier.said.id);
      await compare(`compare:${invoice}`, corrected, { expectedVersion: 1 });
      expect(await getFinding(found.id)).toMatchObject({ outcome: 'CONTRADICTED', run: { version: 1, replaced: true } });

      const ids = async (includeReplaced: boolean) => (await listFindings(caseA, { ...all, includeReplaced })).findings.map((f) => f.id);
      expect(await ids(false)).toContain(corrected.id);
      expect(await ids(false)).not.toContain(found.id);
      expect(await ids(true)).toEqual(expect.arrayContaining([found.id, corrected.id]));
      const claims = (await listClaims(caseA, { ...all, kind: 'invoice_total' })).claims.map((c) => c.id);
      expect(claims).toContain(reread.said.id);
      expect(claims).not.toContain(misread.said.id);
    });

    it('loses when another one finished since it began', async () => {
      const file = await newFile();
      const outcomes = await Promise.allSettled([
        readFile(file, '₹ 85,000', { methodVersion: '1' }),
        readFile(file, '₹ 25,000', { methodVersion: '2' }),
      ]);
      expect(outcomes.map((o) => o.status).sort()).toEqual(['fulfilled', 'rejected']);
      expect(outcomes.find((o) => o.status === 'rejected')).toMatchObject({ reason: { statusCode: 409 } });
      expect(await db.observation.count({ where: { evidenceVersionId: file } })).toBe(1);
    });
  });

  describe('two versions of one document', () => {
    it('are both kept, numbered, and count as one source', async () => {
      const first = await newFile();
      const second = await newFile(caseA, first);
      const old = await readFile(first, '₹ 85,000', { topic: `document:${first}` });
      const now = await readFile(second, '₹ 25,000', { topic: `document:${first}`, expectedVersion: 1 });
      const found = finding(now.said.id, old.said.id);
      await compare(`versions:${first}`, found);

      const view = await getFinding(found.id);
      const [subject, against] = ['SUBJECT', 'CONTRADICTS'].map((role) => view.sources.find((s) => s.role === role)!.claim!);
      expect(subject!.observations[0]).toMatchObject({ evidenceFileId: second, documentVersion: 2, rawValue: '₹ 25,000' });
      expect(against!.observations[0]).toMatchObject({
        evidenceFileId: first, documentVersion: 1, rawValue: '₹ 85,000', language: 'hi',
        locator: { evidenceFileId: first, sha256: `hash-of-${first}`, kind: 'page', page: 4, rect: [300, 90, 385, 102] },
      });
      expect(view.sourceFamilyCount).toBe(1);
    });

    it('are made by an upload that names the earlier file, which must be of the same case', async () => {
      const upload = (text: string, newVersionOf?: string) =>
        ingest({
          user: { id: officer }, caseId: caseA, stream: Readable.from([Buffer.from(`${tag} ${text}`)]), fileName: 'reply.txt',
          declaredMime: 'text/plain', origin: 'UPLOAD', newVersionOf,
        });
      const first = await upload('total 85,000');
      const second = await upload('total 25,000', first.id);
      expect(await db.evidenceVersion.findMany({ where: { id: { in: [first.id, second.id] } }, orderBy: { version: 'asc' } })).toMatchObject([
        { id: first.id, documentId: first.id, version: 1, sha256: first.sha256Hash },
        { id: second.id, documentId: first.id, version: 2, sha256: second.sha256Hash },
      ]);

      stored.length = 0;
      const elsewhere = await newFile(caseB);
      expect((await errorOf(() => upload('another text', elsewhere))).statusCode).toBe(400);
      expect(stored).toEqual([]);
    });

    it('get different numbers when they arrive together', async () => {
      const first = await newFile();
      await Promise.all([newFile(caseA, first), newFile(caseA, first)]);
      const versions = await db.evidenceVersion.findMany({ where: { documentId: first }, orderBy: { version: 'asc' } });
      expect(versions.map((v) => v.version)).toEqual([1, 2, 3]);
    });

    it('cannot be changed under a claim: neither the record nor the file\'s own fingerprint', async () => {
      const id = await newFile();
      expect((await errorOf(() => db.evidenceVersion.update({ where: { id }, data: { recordedAt: new Date() } }))).message).toContain('append-only');
      const pinned = /evidence_version_id_caseId_sha256_fkey/;
      expect((await errorOf(() => db.evidenceFile.update({ where: { id }, data: { sha256Hash: 'other' } }))).message).toMatch(pinned);
      expect((await errorOf(() => db.evidenceFile.delete({ where: { id } }))).message).toMatch(pinned);
      await db.evidenceFile.update({ where: { id }, data: { processingStatus: 'NEEDS_REVIEW' } });
    });
  });

  describe('source families', () => {
    it('count two readers of one document once, and a copy once a reviewer has accepted the link', async () => {
      const [original, copy] = [await newFile(), await newFile()];
      const text = await readFile(original);
      const picture = await readFile(original, '₹ 85,000', { topic: `ocr:${original}`, method: 'ocr' });
      const same: NewFinding = { ...finding(text.said.id, picture.said.id), outcome: 'INCONCLUSIVE' };
      await compare(`readers:${original}`, same);
      expect((await getFinding(same.id)).sourceFamilyCount).toBe(1);

      const copied = await readFile(copy);
      const pair: NewFinding = { ...finding(text.said.id, copied.said.id), outcome: 'INCONCLUSIVE' };
      await compare(`copy:${original}`, pair);
      await recordRun(run([original, copy], { topic: `link:${copy}`, method: 'near-copy' }), {
        relationships: [{ fromVersionId: copy, toVersionId: original, kind: 'DUPLICATE_OF' }],
      });
      expect((await getFinding(pair.id)).sourceFamilyCount).toBe(2);

      const link = await db.sourceRelationship.findFirstOrThrow({ where: { fromVersionId: copy } });
      const decide = (decision: 'ACCEPTED' | 'DISMISSED', expectedReviews: number) =>
        recordReview({ target: 'relationship', id: link.id, reviewerId: officer, decision, reason: 'Same scratch on page 1', expectedReviews });
      await decide('ACCEPTED', 0);
      expect((await getFinding(pair.id)).sourceFamilyCount).toBe(1);
      await decide('DISMISSED', 1);
      expect((await getFinding(pair.id)).sourceFamilyCount).toBe(2);
    });
  });

  describe('a review', () => {
    async function aFinding() {
      const [a, b] = [await readFile(await newFile()), await readFile(await newFile(), '₹ 25,000')];
      const found = finding(a.said.id, b.said.id);
      const topic = `review:${found.id}`;
      await compare(topic, found);
      return { found, topic };
    }
    const decide = (id: string, decision: 'ACCEPTED' | 'DISMISSED', expectedReviews: number, reason = 'The first digit was misread') =>
      recordReview({ target: 'finding', id, reviewerId: officer, decision, reason, expectedReviews });

    it('that dismisses a finding is added beside it and changes nothing in it', async () => {
      const { found } = await aFinding();
      const before = await getFinding(found.id);
      audited.length = 0;
      await decide(found.id, 'DISMISSED', 0);
      expect(await getFinding(found.id)).toEqual({
        ...before,
        // It sets aside what the rule found, so it counts only once a second officer confirms it.
        nextStep: 'A second officer has to look at the last decision. Until then it does not count.',
        reviews: [{
          sequence: 1, decision: 'DISMISSED', reason: 'The first digit was misread',
          reviewer: { id: officer, name: 'Test Officer' }, createdAt: expect.any(String),
          id: expect.any(String), secondOfficer: 'WAITING', answer: null,
        }],
        decisionInForce: null,
      });
      expect(audited).toEqual([expect.objectContaining({ userId: officer, caseId: caseA, resourceType: 'finding', resourceId: found.id })]);
    });

    it('is refused for the second of two officers who decide at once, until they have read the first', async () => {
      const { found } = await aFinding();
      const both = await Promise.allSettled([decide(found.id, 'ACCEPTED', 0), decide(found.id, 'DISMISSED', 0)]);
      expect(both.map((o) => o.status).sort()).toEqual(['fulfilled', 'rejected']);
      expect(both.find((o) => o.status === 'rejected')).toMatchObject({ reason: { statusCode: 409 } });
      await decide(found.id, 'DISMISSED', 1);
      expect((await getFinding(found.id)).reviews).toHaveLength(2);
    });

    it('goes to the newer finding, not to one that was replaced', async () => {
      const { found, topic } = await aFinding();
      const [a, b] = found.sources.map((source) => (source as { claimId: string }).claimId);
      await compare(topic, finding(a!, b!), { methodVersion: '2', expectedVersion: 1 });
      expect((await errorOf(() => decide(found.id, 'ACCEPTED', 0))).statusCode).toBe(409);
    });

    it('needs a reason in the database too', async () => {
      const { found } = await aFinding();
      expect((await errorOf(() => decide(found.id, 'ACCEPTED', 0, '  '))).message).toContain('review_event_gives_a_reason');
    });
  });

  describe('a check that broke off', () => {
    it('is an error and not an outcome, and gives way to a later one that finishes', async () => {
      const file = await newFile();
      const failed = await recordFailedRun(run([file]), 'The reader did not answer in 60 seconds');
      expect((await recordFailedRun(run([file]), 'The reader did not answer in 60 seconds')).id).toBe(failed.id);
      expect(await currentRun(caseA, `read:${file}`)).toBeNull();
      const listed = async () => (await listFindings(caseA, all)).failedChecks.filter((check) => check.id === failed.id);
      expect(await listed()).toMatchObject([{ method: 'text-layer', error: 'The reader did not answer in 60 seconds' }]);

      expect((await readFile(file)).run).toMatchObject({ version: 1, replayed: false });
      expect(await listed()).toEqual([]);
      expect(await db.checkRun.findUnique({ where: { id: failed.id } })).toMatchObject({ status: 'ERROR', version: null });
    });

    it('cannot be stored as a finished one, nor a finished one without its place', async () => {
      const row = {
        caseId: caseA, topic: 'x', inputKey: randomUUID(), method: 'x', methodVersion: '1', startedAt: new Date(), finishedAt: new Date(),
      };
      for (const wrong of [{ status: 'ERROR', version: 1, error: 'e' }, { status: 'ERROR' }, { status: 'COMPLETED' }] as const) {
        expect((await errorOf(() => db.checkRun.create({ data: { ...row, ...wrong } }))).message).toContain('check_run_failure_has_no_place');
      }
    });
  });

  describe('another case', () => {
    it('is refused by the service wherever it is named', async () => {
      const [here, there] = [await newFile(), await newFile(caseB)];
      const mine = await readFile(here);
      const theirs = await readFile(there, '₹ 25,000', { caseId: caseB });
      const attempts: Array<[string[], RunResult]> = [
        [[there], {}],
        [[here], { observations: [observation(there)] }],
        [[here], { claims: [claim(theirs.seen.id)] }],
        [[here], { findings: [finding(mine.said.id, theirs.said.id)] }],
        [[here], { findings: [{ ...finding(mine.said.id, mine.said.id), sources: [{ role: 'CONTRADICTS', observationId: theirs.seen.id }] }] }],
        [[here], { relationships: [{ fromVersionId: here, toVersionId: there, kind: 'DUPLICATE_OF' }] }],
      ];
      for (const [versions, result] of attempts) {
        expect((await errorOf(() => recordRun(run(versions, { topic: randomUUID() }), result))).statusCode).toBe(400);
      }
      expect((await errorOf(() => newFile(caseA, there))).statusCode).toBe(400);
    });

    it('is refused by the database when the service is bypassed', async () => {
      const [here, there] = [await newFile(), await newFile(caseB)];
      const mine = await readFile(here);
      const theirs = await readFile(there, '₹ 25,000', { caseId: caseB });
      const own = finding(mine.said.id, mine.said.id);
      await compare(randomUUID(), own);
      const runId = mine.run.id;
      const unpinned = fileRow(caseB);
      await db.evidenceFile.create({ data: unpinned });
      const inserts: Array<() => PromiseLike<unknown>> = [
        () => db.evidenceVersion.create({ data: { id: unpinned.id, caseId: caseA, sha256: unpinned.sha256Hash, documentId: unpinned.id, version: 1 } }),
        () => db.checkRunInput.create({ data: { runId, evidenceVersionId: there, caseId: caseA } }),
        () => db.observation.create({ data: { runId, evidenceVersionId: there, caseId: caseA, kind: 'x' } }),
        () => db.observation.create({ data: { runId, evidenceVersionId: here, caseId: caseB, kind: 'x' } }),
        () => db.claim.create({ data: { runId, caseId: caseB, kind: 'x', scope: {} } }),
        () => db.claimObservation.create({ data: { claimId: mine.said.id, observationId: theirs.seen.id, caseId: caseA } }),
        () => db.finding.create({ data: { runId, caseId: caseB, ruleId: 'x', outcome: 'UNVERIFIED', scope: {}, detail: {} } }),
        () => db.findingSource.create({ data: { findingId: own.id, caseId: caseA, role: 'CONTEXT', claimId: theirs.said.id } }),
        () => db.findingSource.create({ data: { findingId: own.id, caseId: caseA, role: 'CONTEXT', observationId: theirs.seen.id } }),
        () => db.sourceRelationship.create({ data: { runId, caseId: caseA, fromVersionId: here, toVersionId: there, kind: 'CITES' } }),
        () => db.reviewEvent.create({ data: { caseId: caseA, claimId: theirs.said.id, sequence: 1, decision: 'ACCEPTED', reason: 'x', reviewerId: officer } }),
      ];
      for (const insert of inserts) {
        expect(`${insert} ${(await errorOf(insert)).code}`).toBe(`${insert} P2003`);
      }
      expect(await db.checkRunInput.count({ where: { runId } })).toBe(1);
    });
  });

  it('refuses a change or removal of every record', async () => {
    const { run: { id: runId } } = await readFile(await newFile());
    for (const table of ['check_run', 'check_run_input', 'observation', 'claim', 'claim_observation', 'finding', 'finding_source', 'source_relationship', 'review_event', 'evidence_version']) {
      const count = await db.$queryRawUnsafe<Array<{ n: bigint }>>(`SELECT count(*) AS n FROM "${table}"`);
      expect(`${table} ${count[0]!.n > 0n}`).toBe(`${table} true`);
      expect((await errorOf(() => db.$executeRawUnsafe(`UPDATE "${table}" SET "caseId" = "caseId"`))).message).toContain('append-only');
      expect((await errorOf(() => db.$executeRawUnsafe(`DELETE FROM "${table}"`))).message).toContain('append-only');
    }
    expect(await db.checkRun.count({ where: { id: runId } })).toBe(1);
  });

  it('keeps a time without a known zone as text only', async () => {
    const file = await newFile();
    const shown: NewObservation = { ...observation(file, '21:07'), kind: 'clock', normalizedValue: null, unit: null };
    const from = new Date('2026-01-01T15:29:00Z');
    const guessed = { ...shown, timeFrom: from, timeTo: from };
    expect((await errorOf(() => recordRun(run([file]), { observations: [guessed] }))).message).toContain('observation_time_known');
    await recordRun(run([file]), { observations: [shown] });
    expect(await db.observation.findUnique({ where: { id: shown.id } })).toMatchObject({ rawValue: '21:07', timeFrom: null, timeZone: null });
  });
}
