/**
 * "Is this an FIR?" at every upload of a paper: the answer is stored with the file, the reader still looks, and a
 * paper nobody has answered for proves nothing.
 * Needs a Postgres with the migrations applied: set PGVECTOR_TEST_URL. The database keeps these records, so use a throwaway one.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, mock } from 'bun:test';
import type { Readable } from 'node:stream';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../src/generated/prisma/client.js';
import { fakeSession, serve } from '../helpers/http.js';

const url = Bun.env.PGVECTOR_TEST_URL;

if (!url) {
  describe.skip('"Is this an FIR?" at upload (set PGVECTOR_TEST_URL)', () => {
    it('runs against a real Postgres', () => {});
  });
} else {
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
  const audited: Array<Record<string, any>> = [];
  const record = async (event: Record<string, any>) => void audited.push(event);
  let session = fakeSession({ id: 'nobody', role: 'INSPECTOR' });
  let stored = 0;
  mock.module('../../src/lib/db.js', () => ({ default: db }));
  mock.module('../../src/lib/auth.js', () => ({ auth: { api: { getSession: async () => session } } }));
  mock.module('../../src/audit/audit.service.js', () => ({ audit: { record, recordRead: record }, logAuditAction: record }));
  const store = await import('../../src/storage/object-store.js');
  mock.module('../../src/storage/object-store.js', () => ({
    ...store,
    uploadStream: async (_key: string, body: Readable) => { stored++; for await (const _ of body) void _; },
    downloadAsBuffer: async () => Buffer.alloc(0), downloadStream: async () => { throw new Error('not here'); },
  }));

  const [{ evidenceRouter }, { caseFirRouter }, { sourceLinkRouter }, { provenanceRouter }, { caseRouter }, { checkForFir }, { acceptedSourceLinks }, { markFirPassages }] = await Promise.all([
    import('../../src/routes/evidence.routes.js'), import('../../src/routes/fir.routes.js'), import('../../src/routes/source-link.routes.js'),
    import('../../src/routes/provenance.routes.js'), import('../../src/routes/case.routes.js'), import('../../src/evidence/fir-check.js'),
    import('../../src/provenance/accepted-links.js'), import('../../src/rag/fir-passages.js'),
  ]);
  const server = serve([
    ['/api/evidence', evidenceRouter], ['/api/cases', caseFirRouter], ['/api', sourceLinkRouter], ['/api', provenanceRouter], ['/api/cases', caseRouter],
  ]);

  const tag = `asked-${Date.now()}`;
  const id = (name: string) => `${tag}-${name}`;
  const day = new Date('2026-12-05T10:00:00Z');
  const FORM = 'FIRST INFORMATION REPORT (Under Section 173 B.N.S.S.)\nN.C.R.B I.I.F.-I\nDistrict/Unit: Samplepur P.S.: Model Town Year: 2026 FIR No.: 0042';
  const TYPED = 'To,\nThe Station House Officer, Model Town\nSubject: Complaint about a theft of money\nSir, on 5 December my bag was taken.';
  const BILL = 'Tax invoice of Sample Traders\ntotal INR 85,000.00';
  const as = (name: string) => (session = fakeSession({ id: id(name), role: 'INSPECTOR', policeStationId: id('station') }));

  async function answered(res: Response) {
    const text = await res.text();
    return { status: res.status, body: (text.startsWith('{') ? JSON.parse(text) : { message: text }) as any };
  }
  const call = async (path: string, body?: unknown) => answered(await fetch(`${server.url}/api${path}`, body === undefined
    ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }));

  interface Sent { name: string; says?: string; type?: string; bytes?: string }
  /** One request with these files, each with the answer that goes ahead of it. */
  async function send(caseName: string, files: Sent[], query = '') {
    const form = new FormData();
    for (const { name, says, type = 'application/pdf', bytes } of files) {
      if (says) form.append('firAnswer', says);
      form.append('file', new Blob([bytes ?? `%PDF-1.7\n${id(name)}`], { type }), `${name}.${type === 'text/csv' ? 'csv' : type === 'image/jpeg' ? 'jpg' : 'pdf'}`);
    }
    return answered(await fetch(`${server.url}/api/evidence/cases/${id(caseName)}${query}`, { method: 'POST', body: form }));
  }
  const idOf = new Map<string, string>();
  /** Sent, and the id noted under its name. */
  async function given(caseName: string, name: string, says?: string, more: { type?: string; bytes?: string; query?: string } = {}) {
    const { status, body } = await send(caseName, [{ name, ...(says && { says }), ...more }], more.query);
    expect([name, status, body.data?.errors]).toEqual([name, 202, undefined]);
    idOf.set(name, body.data.results[0].evidenceFileId);
    return body.data.results[0];
  }
  /** What the reader does with a file, once a scan has cleared it. */
  async function read(name: string, text: string | null, processingStatus: 'COMPLETED' | 'FAILED' = 'COMPLETED') {
    const evidenceFileId = idOf.get(name)!;
    const { caseId } = await db.evidenceFile.findUniqueOrThrow({ where: { id: evidenceFileId } });
    await db.caseNarrativeEmbedding.deleteMany({ where: { evidenceFileId } });
    if (text) await db.caseNarrativeEmbedding.create({ data: {
      id: crypto.randomUUID(), caseId, evidenceFileId, textSnippet: text, chunkIndex: 0, page: 1, contentHash: 'x', embeddingModel: 'x', embeddingDim: 8,
    } as never });
    if (processingStatus === 'COMPLETED') await checkForFir(evidenceFileId);
    await db.evidenceFile.update({ where: { id: evidenceFileId }, data: { scanStatus: 'CLEAN', processingStatus } });
  }
  const row = (name: string) => db.evidenceFile.findUniqueOrThrow({ where: { id: idOf.get(name)! } });
  const answers = (name: string) => db.firAnswer.findMany({ where: { evidenceFileId: idOf.get(name)! }, orderBy: { number: 'asc' } });
  const said = async (work: Promise<unknown>) => work.then(() => 'accepted', (error) => `${error} ${JSON.stringify(error)}`);
  const inCase = (name: string) => `/cases/${id(name)}`;
  /** Whether the file may speak for the table of its case. */
  const speaks = async (caseName: string, name: string) => {
    const { status, body } = await call(`${inCase(caseName)}/source-links`, { fromFileId: idOf.get(name)!, toFileId: idOf.get(`${caseName}-table`)!, kind: 'SUPPORTS', reason: 'Same sum' });
    return { status, message: body.message as string };
  };
  const listed = async (caseName: string, name: string) => {
    const { items, firs } = (await call(`/evidence/cases/${id(caseName)}`)).body.data;
    const isIt = (file: any) => file.id === idOf.get(name);
    return items.some(isIt) ? { place: 'evidence', what: items.find(isIt).what } : { place: 'fir', what: firs.find(isIt)?.what };
  };
  const panel = async (caseName: string, name: string) => {
    const { current, others, asked } = (await call(`${inCase(caseName)}/fir`)).body.data;
    const place = Object.entries({ current: [current], others, asked }).find(([, files]) => files.some((file: any) => file?.id === idOf.get(name)));
    return place && { place: place[0], file: place[1].find((file: any) => file?.id === idOf.get(name)) };
  };
  const decide = (caseName: string, name: string, answer: string, answersSeen: number, more: object = {}) =>
    call(`${inCase(caseName)}/fir/answers`, { evidenceFileId: idOf.get(name)!, answer, answersSeen, ...more });

  const CASES = ['a', 'b', 'c', 'd', 'e', 'f'];
  beforeAll(async () => {
    await db.policeStation.create({ data: { id: id('station'), name: tag, code: tag, district: 'd', state: 's' } });
    await db.user.createMany({ data: ['officer', 'second', 'viewer'].map((name) => ({ id: id(name), name: `Test ${name}`, email: `${id(name)}@example.test` })) });
    await db.case.createMany({ data: CASES.map((name) => ({
      id: id(name), firNumber: id(name), firYear: 2026, policeStationId: id('station'), offenseType: 'CHEATING', narrative: 'x', occurredAt: day, registeredAt: day,
    })) });
    await db.caseAssignment.createMany({ data: [
      ...CASES.flatMap((name) => ['officer', 'second'].map((who) => ({ caseId: id(name), userId: id(who), role: 'OWNER' as const, grantedById: id('officer') }))),
      { caseId: id('a'), userId: id('viewer'), role: 'VIEWER' as const, grantedById: id('officer') },
    ] });
    as('officer');
    for (const name of CASES) {
      await given(name, `${name}-table`, undefined, { type: 'text/csv', bytes: `sum\n${id(name)}` });
      await db.evidenceFile.update({ where: { id: idOf.get(`${name}-table`)! }, data: { scanStatus: 'CLEAN', processingStatus: 'NEEDS_REVIEW' } });
    }
  });
  afterAll(async () => { server.close(); await db.$disconnect(); });
  beforeEach(() => { as('officer'); audited.length = 0; stored = 0; });

  describe('each answer', () => {
    it('"No" is on record with the file, its officer and the time, and the file is evidence once it was read', async () => {
      const result = await given('a', 'no', 'NOT_FIR');
      expect(result).toMatchObject({ sourceType: null, duplicate: false, firNote: null });
      expect(await answers('no')).toMatchObject([{ number: 1, answer: 'NOT_FIR', atUpload: true, reason: null, typeBefore: null, typeAfter: null, answeredById: id('officer'), caseId: id('a') }]);
      expect(audited).toContainEqual(expect.objectContaining({
        action: 'WRITE', userId: id('officer'), caseId: id('a'), resourceId: idOf.get('no'), metadata: expect.objectContaining({ answer: 'NOT_FIR', atUpload: true }),
      }));
      await db.evidenceFile.update({ where: { id: idOf.get('no')! }, data: { scanStatus: 'CLEAN' } });
      // The machine has not looked yet, whatever was said.
      expect(await speaks('a', 'no')).toMatchObject({ status: 409 });
      await read('no', BILL);
      expect(await listed('a', 'no')).toEqual({ place: 'evidence', what: { kind: 'EVIDENCE', checked: true, mayProve: true, question: null, note: null } });
      expect(await speaks('a', 'no')).toMatchObject({ status: 201 });
      // The panel of the FIR has the answer for the file's own view.
      expect(await panel('a', 'no')).toMatchObject({ place: 'asked', file: { question: null, answers: [{ answer: 'NOT_FIR', atUpload: true, by: 'Test officer' }] } });
    });

    it('"Yes, the FIR of this case" makes it that, also under another kind', async () => {
      const result = await given('b', 'yes', 'THIS_CASE', { query: '?sourceType=BANK_STATEMENT' });
      expect(result).toMatchObject({ sourceType: 'FIR' });
      expect(await answers('yes')).toMatchObject([{ answer: 'THIS_CASE', atUpload: true, typeBefore: 'BANK_STATEMENT', typeAfter: 'FIR' }]);
      await read('yes', FORM);
      expect(await panel('b', 'yes')).toMatchObject({ place: 'current', file: { question: null, answers: [{ answer: 'THIS_CASE' }] } });
      expect(await listed('b', 'yes')).toMatchObject({ place: 'fir', what: { kind: 'FIR', mayProve: false } });
      expect(await speaks('b', 'yes')).toMatchObject({ status: 400 });
    });

    it('"Yes, an FIR of another matter" is never the FIR of this case and never proof', async () => {
      await given('c', 'theirs', 'OTHER_MATTER');
      expect(await db.caseFirChoice.count({ where: { caseId: id('c') } })).toBe(0);
      await read('theirs', FORM);
      expect(await panel('c', 'theirs')).toMatchObject({ place: 'others', file: { ofOtherMatter: true, answers: [{ answer: 'OTHER_MATTER', atUpload: true }] } });
      expect(await speaks('c', 'theirs')).toMatchObject({ status: 400 });
      expect((await call(`${inCase('c')}/fir`)).body.data.current).toBeNull();
    });

    it('goes with the file right after it, and with no other', async () => {
      const { status, body } = await send('a', [{ name: 'first', says: 'NOT_FIR' }, { name: 'second' }, { name: 'third', says: 'OTHER_MATTER' }]);
      expect(status).toBe(202);
      for (const result of body.data.results) idOf.set(result.fileName.replace('.pdf', ''), result.evidenceFileId);
      expect((await answers('first')).map(({ answer }) => answer)).toEqual(['NOT_FIR']);
      expect(await answers('second')).toEqual([]);
      expect((await answers('third')).map(({ answer }) => answer)).toEqual(['OTHER_MATTER']);
    });

    it('is refused before anything is stored when it is not known, or says the opposite of the kind', async () => {
      for (const [says, query] of [['MAYBE', ''], ['NOT_FIR', '?sourceType=FIR']] as const) {
        const { status, body } = await send('a', [{ name: 'bad', says }], query);
        expect([says, status, stored]).toEqual([says, 400, 0]);
        expect(body.message).toMatch(/FIR/);
      }
    });

    it('is only for an officer who may add files to the case', async () => {
      as('viewer');
      expect([403, 404]).toContain((await send('a', [{ name: 'not-mine', says: 'NOT_FIR' }])).status);
      expect([stored, await db.evidenceFile.count({ where: { originalFileName: 'not-mine.pdf', caseId: id('a') } })]).toEqual([0, 0]);
    });
  });

  describe('a paper nobody has answered for', () => {
    it('is taken, stands in the list with the question, and proves nothing until an officer has answered', async () => {
      await given('d', 'silent');
      await read('silent', BILL);
      const { place, what } = await listed('d', 'silent');
      expect([place, what.kind, what.mayProve, what.question]).toEqual(['evidence', 'EVIDENCE', false, 'NOT_ASKED']);
      expect(what.note).toMatch(/Nobody has said/);
      const refusal = await speaks('d', 'silent');
      expect(refusal.status).toBe(400);
      expect(refusal.message).toMatch(/Nobody has said/);
      expect(await panel('d', 'silent')).toMatchObject({ place: 'asked', file: { question: 'NOT_ASKED' } });
      expect((await call(`${inCase('d')}/overview`)).body.data.evidence).toMatchObject({ total: 2, waiting: 1, fir: 0 });
    });

    it('counts for nothing in a result, a link or an answer that was there before', async () => {
      const [caseId, fileId, own] = [id('d'), idOf.get('silent')!, crypto.randomUUID()];
      const run = { caseId, version: 1, method: 'x', methodVersion: '1', status: 'COMPLETED' as const, startedAt: day, finishedAt: day };
      await db.$transaction(async (tx) => {
        await tx.checkRun.create({ data: { id: own, topic: own, inputKey: own, ...run } });
        await tx.checkRunInput.create({ data: { runId: own, evidenceVersionId: fileId, caseId } });
        await tx.observation.create({ data: { id: own, caseId, runId: own, evidenceVersionId: fileId, kind: 'x', rawValue: '1', normalizedValue: '1' } });
        await tx.finding.create({ data: { id: own, caseId, runId: own, ruleId: 'x', outcome: 'SUPPORTED', scope: {}, detail: {} } });
        await tx.findingSource.create({ data: { caseId, findingId: own, role: 'SUPPORTS', observationId: own } });
        await tx.sourceRelationship.create({ data: { id: own, caseId, runId: own, fromVersionId: fileId, toVersionId: idOf.get('d-table')!, kind: 'SUPPORTS' } });
        await tx.reviewEvent.create({ data: { caseId, sequence: 1, relationshipId: own, decision: 'ACCEPTED', reason: 'x', reviewerId: id('officer') } as never });
      });
      const passage = (await db.caseNarrativeEmbedding.findFirstOrThrow({ where: { evidenceFileId: fileId } })).id;
      const seen = async () => ({
        finding: (await call(`/findings/${own}`)).body.data,
        links: (await acceptedSourceLinks(caseId)).map((link) => link.id),
        passage: (await markFirPassages(caseId, [{ chunkId: passage, text: 'x' } as never]))[0]!.fir ?? null,
      });
      const before = await seen();
      expect(before.finding).toMatchObject({ firPart: { counts: false }, sourceFamilyCount: 0, sourceCount: { files: 0 } });
      expect(before.finding.firPart.note).toMatch(/nobody has said/i);
      expect(before.links).toEqual([]);
      expect(before.passage).toMatch(/not proof/i);
      expect((await call(`/findings/${own}/reviews`, { decision: 'ACCEPTED', reason: 'Seen', expectedReviews: 0 })).status).toBe(400);

      expect((await decide('d', 'silent', 'NOT_FIR', 0)).status).toBe(400); // later than the upload, "no" needs a reason
      expect((await decide('d', 'silent', 'NOT_FIR', 0, { reason: 'It is a bill' })).status).toBe(201);
      const after = await seen();
      expect(after).toMatchObject({ finding: { firPart: null, sourceCount: { files: 1 } }, links: [own], passage: null });
      expect(await speaks('d', 'silent')).toMatchObject({ status: 200 }); // the link from before counts again
    });

    it('is asked about as a picture only when it was given as a paper', async () => {
      const bytes = (name: string) => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...new TextEncoder().encode(id(name))]);
      for (const [name, query] of [['street', '?sourceType=PHOTO'], ['no-kind', ''], ['page', '?sourceType=BANK_STATEMENT']] as const) {
        const form = new FormData();
        form.append('file', new Blob([bytes(name)], { type: 'image/jpeg' }), `${name}.jpg`);
        const { body } = await answered(await fetch(`${server.url}/api/evidence/cases/${id('d')}${query}`, { method: 'POST', body: form }));
        idOf.set(name, body.data.results[0].evidenceFileId);
        await read(name, 'SAMPLE STORES open 9 to 5');
      }
      expect((await listed('d', 'street')).what).toMatchObject({ mayProve: true, question: null });
      expect((await listed('d', 'no-kind')).what).toMatchObject({ mayProve: true, question: null });
      expect((await listed('d', 'page')).what).toMatchObject({ mayProve: false, question: 'NOT_ASKED' });
    });
  });

  describe('when the answer and the paper do not agree', () => {
    for (const [what, name, text] of [['the printed form', 'form', FORM], ['the title of a complaint', 'typed', TYPED]] as const) {
      it(`"No" does not switch off the reader: ${what} makes it an FIR until an officer decides with a reason`, async () => {
        await given('e', name, 'NOT_FIR');
        await read(name, text);
        expect(await listed('e', name)).toMatchObject({ place: 'fir', what: { kind: 'FIR_SUSPECTED', mayProve: false } });
        expect(await panel('e', name)).toMatchObject({ place: 'asked', file: { question: 'DISAGREES', answers: [{ answer: 'NOT_FIR', atUpload: true }] } });
        expect(await speaks('e', name)).toMatchObject({ status: 400 });

        // Nothing without a reason, whichever way it goes, and nothing without having read the first answer.
        for (const answer of ['NOT_FIR', 'THIS_CASE', 'OTHER_MATTER']) expect([answer, (await decide('e', name, answer, 1)).status]).toEqual([answer, 400]);
        expect((await decide('e', name, 'NOT_FIR', 0, { reason: 'A page of a guide' })).status).toBe(409);
        as('viewer');
        expect([403, 404]).toContain((await decide('e', name, 'NOT_FIR', 1, { reason: 'A page of a guide' })).status);
        as('second');
        expect((await decide('e', name, 'NOT_FIR', 1, { reason: 'A page of a guide' })).status).toBe(201);

        expect(await answers(name)).toMatchObject([
          { number: 1, answer: 'NOT_FIR', atUpload: true, formSeen: false, answeredById: id('officer') },
          { number: 2, answer: 'NOT_FIR', atUpload: false, formSeen: true, reason: 'A page of a guide', answeredById: id('second') },
        ]);
        expect(await speaks('e', name)).toMatchObject({ status: 201 });
        // Read once more: this was seen when it was decided.
        await read(name, text);
        expect(await listed('e', name)).toMatchObject({ place: 'evidence', what: { mayProve: true } });
      });
    }

    it('a later "No" of the panel is looked at in the same way when the form is found only afterwards', async () => {
      await given('e', 'scan');
      await read('scan', null);
      expect((await listed('e', 'scan')).what).toMatchObject({ question: 'NOT_CHECKED' });
      expect((await decide('e', 'scan', 'NOT_FIR', 0, { reason: 'A map, I think' })).status).toBe(201);
      await read('scan', FORM);
      expect(await panel('e', 'scan')).toMatchObject({ place: 'asked', file: { question: 'DISAGREES' } });
      expect(await speaks('e', 'scan')).toMatchObject({ status: 400 });
    });

    it('a paper nobody can read rests on the word of the officer, once the reader has tried', async () => {
      await given('e', 'faint', 'NOT_FIR');
      await db.evidenceFile.update({ where: { id: idOf.get('faint')! }, data: { scanStatus: 'CLEAN', processingStatus: 'PROCESSING' } });
      expect(await speaks('e', 'faint')).toMatchObject({ status: 409 });
      await read('faint', null, 'FAILED');
      expect(await speaks('e', 'faint')).toMatchObject({ status: 201 });
    });

    it('a wrong "Yes" for a bill is asked about, and its kind is not changed by itself', async () => {
      await given('f', 'bill', 'THIS_CASE');
      await read('bill', BILL);
      expect(await row('bill')).toMatchObject({ sourceType: 'FIR' });
      expect(await panel('f', 'bill')).toMatchObject({ place: 'current', file: { question: 'NOT_RECOGNISED', answers: [{ answer: 'THIS_CASE', atUpload: true }] } });
      expect(await speaks('f', 'bill')).toMatchObject({ status: 400 });
    });
  });

  describe('the same file again', () => {
    it('with the same answer adds that answer and nothing else', async () => {
      await given('f', 'twice', 'NOT_FIR');
      const again = await given('f', 'twice', 'NOT_FIR');
      expect(again).toMatchObject({ duplicate: true, firNote: null });
      expect((await answers('twice')).map(({ number, answer }) => [number, answer])).toEqual([[1, 'NOT_FIR'], [2, 'NOT_FIR']]);
    });

    it('with "Yes" after "No" becomes an FIR, says so, and keeps both answers', async () => {
      await read('twice', BILL);
      expect(await speaks('f', 'twice')).toMatchObject({ status: 201 });
      as('second');
      const again = await given('f', 'twice', 'OTHER_MATTER');
      expect(again).toMatchObject({ duplicate: true, sourceType: 'FIR' });
      expect(again.firNote).toMatch(/Another answer/);
      expect((await answers('twice')).map(({ answer, answeredById }) => [answer, answeredById])).toEqual([
        ['NOT_FIR', id('officer')], ['NOT_FIR', id('officer')], ['OTHER_MATTER', id('second')],
      ]);
      expect(await speaks('f', 'twice')).toMatchObject({ status: 400 });
    });

    it('with "No" does not make an FIR into something else: it is kept, and an officer has to decide', async () => {
      // The FIR of the case, and one of another matter.
      for (const [name, seen, isCurrent] of [['bill', 1, true], ['twice', 3, false]] as const) {
        const before = await row(name);
        const again = await given('f', name, 'NOT_FIR');
        expect(again.firNote).toMatch(/on record/);
        expect(await row(name)).toMatchObject({ sourceType: 'FIR', firStanding: before.firStanding });
        const { place, file } = (await panel('f', name))!;
        expect([place, file.question, file.answers.length]).toEqual([isCurrent ? 'current' : 'others', 'DISAGREES', seen + 1]);
      }
      expect((await decide('f', 'twice', 'NOT_FIR', 4, { reason: 'It is a bill after all' })).status).toBe(201);
      expect(await speaks('f', 'twice')).toMatchObject({ status: 200 });
    });

    it('without an answer changes nothing about it', async () => {
      const before = await answers('twice');
      expect(await given('f', 'twice')).toMatchObject({ duplicate: true, firNote: null });
      expect(await answers('twice')).toEqual(before);
    });

    it('with "No" for a file that was never looked through is looked through first', async () => {
      await given('f', 'old');
      const evidenceFileId = idOf.get('old')!;
      await db.caseNarrativeEmbedding.create({ data: {
        id: crypto.randomUUID(), caseId: id('f'), evidenceFileId, textSnippet: FORM, chunkIndex: 0, page: 1, contentHash: 'x', embeddingModel: 'x', embeddingDim: 8,
      } as never });
      await db.evidenceFile.update({ where: { id: evidenceFileId }, data: { scanStatus: 'CLEAN', processingStatus: 'COMPLETED', firStanding: null } });
      await given('f', 'old', 'NOT_FIR');
      expect(await panel('f', 'old')).toMatchObject({ file: { question: 'DISAGREES' } });
    });

    it('at the same moment from two officers keeps one file and both answers', async () => {
      const both = await Promise.all(['NOT_FIR', 'OTHER_MATTER'].map((says) => send('f', [{ name: 'at-once', says }])));
      expect(both.map(({ status }) => status)).toEqual([202, 202]);
      const ids = new Set(both.map(({ body }) => body.data.results[0].evidenceFileId));
      expect(ids.size).toBe(1);
      idOf.set('at-once', [...ids][0]);
      expect((await answers('at-once')).map(({ answer }) => answer).sort()).toEqual(['NOT_FIR', 'OTHER_MATTER']);
      expect(await row('at-once')).toMatchObject({ sourceType: 'FIR' });
    });
  });

  describe('the database', () => {
    it('takes a "No" without a reason only from an upload, and lets no such answer clear an FIR', async () => {
      const answer = { caseId: id('e'), number: 9, answer: 'NOT_FIR' as const, answeredById: id('officer') };
      expect(await said(db.firAnswer.create({ data: { ...answer, evidenceFileId: idOf.get('scan')! } }))).toContain('fir_answer_explained');
      await given('e', 'held', 'NOT_FIR');
      await read('held', FORM);
      expect(await said(db.evidenceFile.update({ where: { id: idOf.get('held')! }, data: { firStanding: 'SAID_NOT_FIR' } }))).toContain('fir_stays_an_fir');
    });
  });
}
