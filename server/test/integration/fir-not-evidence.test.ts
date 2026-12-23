/**
 * An FIR is what the case has to prove. It is never used as proof, by any route and not by the database either.
 * Needs a Postgres with the migrations applied: set PGVECTOR_TEST_URL. The database keeps these records, so use a throwaway one.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, mock } from 'bun:test';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../src/generated/prisma/client.js';
import { fakeSession, serve } from '../helpers/http.js';
import { workingCopies } from '../helpers/working-copies.js';

const url = Bun.env.PGVECTOR_TEST_URL;

if (!url) {
  describe.skip('An FIR is never evidence (set PGVECTOR_TEST_URL)', () => {
    it('runs against a real Postgres', () => {});
  });
} else {
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
  const audited: Array<Record<string, any>> = [];
  const record = async (event: Record<string, any>) => void audited.push(event);
  let session = fakeSession({ id: 'nobody', role: 'INSPECTOR' });
  mock.module('../../src/lib/db.js', () => ({ default: db }));
  mock.module('../../src/lib/auth.js', () => ({ auth: { api: { getSession: async () => session } } }));
  mock.module('../../src/audit/audit.service.js', () => ({ audit: { record, recordRead: record }, logAuditAction: record }));
  mock.module('../../src/evidence/copies/working-copy.js', () => workingCopies());
  mock.module('../../src/evidence/media/media-service.client.js', () => ({
    fingerprintPicture: async () => ({ hash: '0'.repeat(64), detail: 0 }), readRecording: async () => null, makePictures: async () => null, viewMoment: async () => null, askForPlayingCopy: async () => null,
  }));

  const [{ financeRouter }, { referencesRouter }, { sourceLinkRouter }, { provenanceRouter }, { mediaRouter }, { caseFirRouter }, { evidenceRouter }, { caseRouter },
    { caseTimelineRouter }, { graphRouter }, { default: dashboardRouter }] = await Promise.all([
    import('../../src/routes/finance.routes.js'), import('../../src/routes/references.routes.js'), import('../../src/routes/source-link.routes.js'),
    import('../../src/routes/provenance.routes.js'), import('../../src/routes/media.routes.js'), import('../../src/routes/fir.routes.js'),
    import('../../src/routes/evidence.routes.js'), import('../../src/routes/case.routes.js'), import('../../src/routes/case-timeline.routes.js'),
    import('../../src/routes/graph.routes.js'), import('../../src/routes/dashboard.routes.js'),
  ]);
  const server = serve([
    ['/api/cases', caseFirRouter], ['/api', sourceLinkRouter], ['/api', financeRouter], ['/api', referencesRouter], ['/api', provenanceRouter], ['/api/evidence', mediaRouter],
    ['/api/evidence', evidenceRouter], ['/api/cases/:id/timeline', caseTimelineRouter], ['/api/cases', caseRouter], ['/api/graph', graphRouter], ['/api/dashboard', dashboardRouter],
  ]);

  const tag = `notproof-${Date.now()}`;
  const id = (name: string) => `${tag}-${name}`;
  const day = new Date('2026-12-05T10:00:00Z');
  const FORM = 'FIRST INFORMATION REPORT (Under Section 173 B.N.S.S.)\nN.C.R.B I.I.F.-I\nDistrict/Unit: Samplepur P.S.: Model Town Year: 2026 FIR No.: 0042';
  const BILL = 'Tax invoice of Sample Traders, total INR 85,000.00';
  const said = async (work: Promise<unknown>) => work.then(() => 'accepted', (error) => `${error} ${JSON.stringify(error)}`);
  const as = (name: string, role = 'INSPECTOR') => (session = fakeSession({ id: id(name), role, policeStationId: id('station') }));

  async function call(path: string, body?: unknown) {
    const res = await fetch(`${server.url}/api${path}`, body === undefined
      ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const text = await res.text();
    return { status: res.status, body: (text.startsWith('{') ? JSON.parse(text) : { message: text }) as any };
  }

  let minutes = 0;
  /** A stored file, with the text a reader found in it. */
  async function file(name: string, caseName: string, { text, ...over }: { text?: string; [field: string]: unknown } = {}) {
    await db.evidenceFile.create({ data: {
      id: id(name), caseId: id(caseName), originalFileName: `${name}.pdf`, declaredMimeType: 'application/pdf', detectedMimeType: 'application/pdf', sizeBytes: 1,
      sha256Hash: id(name), sha512Hash: id(name), storageKey: id(name), scanStatus: 'CLEAN', processingStatus: 'COMPLETED', uploadedById: id('officer'),
      uploadedAt: new Date(day.getTime() + ++minutes * 60_000), ...over,
    } });
    if (text) await db.caseNarrativeEmbedding.create({ data: {
      id: id(`${name}-text`), caseId: id(caseName), evidenceFileId: id(name), textSnippet: text, chunkIndex: 0, page: 1, contentHash: id(name), embeddingModel: 'x', embeddingDim: 8,
    } as never });
  }
  /** A run with one value, one claim and, where a role is given, one finding on it: what a bug in the code could try to write. */
  async function written(fileName: string, caseName: string, role?: 'SUBJECT' | 'SUPPORTS' | 'CONTRADICTS' | 'CONTEXT', use: 'claim' | 'observation' = 'observation') {
    const [caseId, fileId, own] = [id(caseName), id(fileName), crypto.randomUUID()];
    await db.evidenceVersion.createMany({ data: [{ id: fileId, caseId, sha256: fileId, documentId: fileId, version: 1 }], skipDuplicates: true });
    await db.$transaction(async (tx) => {
      await tx.checkRun.create({ data: { id: own, caseId, topic: own, version: 1, inputKey: own, method: 'x', methodVersion: '1', status: 'COMPLETED', startedAt: day, finishedAt: day } });
      await tx.checkRunInput.create({ data: { runId: own, evidenceVersionId: fileId, caseId } });
      await tx.observation.create({ data: { id: own, caseId, runId: own, evidenceVersionId: fileId, kind: 'x', rawValue: '1', normalizedValue: '1' } });
      if (use === 'claim') {
        await tx.claim.create({ data: { id: own, caseId, runId: own, kind: 'x', scope: {}, normalizedValue: '1' } });
        await tx.claimObservation.create({ data: { claimId: own, observationId: own, caseId } });
      }
      if (!role) return;
      await tx.finding.create({ data: { id: own, caseId, runId: own, ruleId: 'x', outcome: 'SUPPORTED', scope: {}, detail: {} } });
      await tx.findingSource.create({ data: { caseId, findingId: own, role, ...(use === 'claim' ? { claimId: own } : { observationId: own }) } });
    });
    return own;
  }
  async function linked(from: string, to: string, kind: 'SUPPORTS' | 'CONTRADICTS' | 'CITES', caseName = 'a') {
    const [caseId, own] = [id(caseName), crypto.randomUUID()];
    await db.evidenceVersion.createMany({ data: [from, to].map((name) => ({ id: id(name), caseId, sha256: id(name), documentId: id(name), version: 1 })), skipDuplicates: true });
    await db.checkRun.create({ data: { id: own, caseId, topic: own, version: 1, inputKey: own, method: 'x', methodVersion: '1', status: 'COMPLETED', startedAt: day, finishedAt: day } });
    await db.sourceRelationship.create({ data: { id: own, caseId, runId: own, fromVersionId: id(from), toVersionId: id(to), kind } });
    return own;
  }
  const decided = (column: 'findingId' | 'claimId' | 'relationshipId', target: string, decision: 'ACCEPTED' | 'DISMISSED', caseName = 'a') =>
    db.reviewEvent.create({ data: { caseId: id(caseName), sequence: 1, [column]: target, decision, reason: 'x', reviewerId: id('officer') } as never });

  beforeAll(async () => {
    await db.policeStation.create({ data: { id: id('station'), name: tag, code: tag, district: 'd', state: 's' } });
    await db.user.createMany({ data: ['officer', 'viewer', 'stranger'].map((name) => ({ id: id(name), name: `Test ${name}`, email: `${id(name)}@example.test` })) });
    await db.case.createMany({ data: ['a', 'b', 'c', 'd', 'e'].map((name) => ({
      id: id(name), firNumber: id(name), firYear: 2026, policeStationId: id('station'), offenseType: 'CHEATING', narrative: 'x', occurredAt: day, registeredAt: day,
    })) });
    await db.caseAssignment.createMany({ data: [
      ...['a', 'b', 'c', 'd', 'e'].map((name) => ({ caseId: id(name), userId: id('officer'), role: 'OWNER' as const, grantedById: id('officer') })),
      { caseId: id('a'), userId: id('viewer'), role: 'VIEWER' as const, grantedById: id('officer') },
    ] });
    // The case as an officer would leave it: its FIR, a bill, an FIR added by mistake as a file of no kind, and files nobody has read.
    await file('fir', 'a', { sourceType: 'FIR', text: FORM });
    await file('bill', 'a', { text: BILL, firStanding: 'SAID_NOT_FIR' });
    await file('bill-2', 'a', { text: `${BILL}, second copy`, firStanding: 'SAID_NOT_FIR' });
    await file('wrong', 'a', { text: FORM });
    await file('waiting', 'a', { processingStatus: 'PROCESSING' });
    await file('broken', 'a', { processingStatus: 'FAILED' });
    await file('blank-scan', 'a');
    await file('photo', 'a', { sourceType: 'PHOTO', processingStatus: 'PROCESSING', detectedMimeType: 'image/jpeg' });
    await file('table', 'a', { detectedMimeType: 'text/csv', processingStatus: 'NEEDS_REVIEW' });
  });
  afterAll(async () => { server.close(); await db.$disconnect(); });
  beforeEach(() => { as('officer'); audited.length = 0; });

  const A = `/cases/${tag}-a`;
  const SENTENCE = /^[^.]+\.( [^.]+\.)?$/;

  describe('every way to use a file as proof', () => {
    const reference = (name: string) => ({
      evidenceFileId: id(name), agency: 'Sample Bank', authorisedBy: 'Manager R. Rao', authorityReference: 'Letter 12', receivedHow: 'By post to this office', receivedOn: '2026-12-01',
      covers: [{ field: 'Total', value: '85,000.00' }],
    });
    const ways: Array<[string, (name: string) => Promise<{ status: number; body: any }>]> = [
      ['the bill of a comparison', (name) => call(`${A}/financial-comparisons`, { check: 'INVOICE_TOTAL', invoiceFileId: id(name), sourceFileId: id('bill-2') })],
      ['the other paper of a comparison', (name) => call(`${A}/financial-comparisons`, { check: 'INVOICE_TOTAL', invoiceFileId: id('bill-2'), sourceFileId: id(name) })],
      ['the origin of a paper', (name) => call(`${A}/evidence/${id(name)}/authority`, { state: 'AUTHENTICATED', how: 'Asked the sender by phone' })],
      ['an authorised reference', (name) => call(`${A}/authorised-references`, reference(name))],
      ['what a value is checked against', (name) => call(`${A}/reference-checks`, { referenceFileId: id(name), subjectFileId: id('bill-2'), fields: [{ field: 'Total', value: '85,000.00' }] })],
      ['a file that supports another', (name) => call(`${A}/source-links`, { fromFileId: id(name), toFileId: id('bill-2'), kind: 'SUPPORTS', reason: 'Same sum' })],
      ['a file that contradicts another', (name) => call(`${A}/source-links`, { fromFileId: id(name), toFileId: id('bill-2'), kind: 'CONTRADICTS', reason: 'Other sum' })],
    ];
    for (const [what, use] of ways) {
      it(`refuses an FIR as ${what}, with one plain sentence`, async () => {
        const { status, body } = await use('fir');
        expect(status).toBe(400);
        expect(body.message).toMatch(/FIR/);
        expect(body.message).toMatch(SENTENCE);
      });
      it(`refuses a file that looks like an FIR, and one that was not checked, as ${what}`, async () => {
        // One that is still being read may be tried again later; the others need the word of an officer.
        for (const [name, code, says] of [
          ['wrong', 400, /looks like an FIR/], ['waiting', 409, /not.*checked/i], ['broken', 400, /not.*checked/i], ['blank-scan', 400, /not.*checked/i],
        ] as const) {
          const { status, body } = await use(name);
          expect([name, status]).toEqual([name, code]);
          expect(body.message).toMatch(says);
        }
      });
    }

    it('refuses a picture of an FIR in the search for frames, and takes an ordinary photograph before it was read', async () => {
      await file('page-photo', 'a', { sourceType: 'PHOTO', detectedMimeType: 'image/jpeg', text: FORM });
      expect((await call(`/evidence/${id('page-photo')}/media/frame-candidates`, {})).status).toBe(400);
      expect((await call(`/evidence/${id('photo')}/media/frame-candidates`, {})).status).toBeLessThan(300);
    });

    it('leaves ordinary papers and tables alone', async () => {
      expect((await call(`${A}/source-links`, { fromFileId: id('bill'), toFileId: id('bill-2'), kind: 'SUPPORTS', reason: 'Same sum' })).status).toBe(201);
      expect((await call(`${A}/source-links`, { fromFileId: id('table'), toFileId: id('bill-2'), kind: 'SUPPORTS', reason: 'Same sum' })).status).toBe(201);
      expect((await call(`${A}/evidence/${id('bill')}/authority`, { state: 'AUTHENTICATED', how: 'Asked the sender by phone' })).status).toBe(201);
    });

    it('lets an FIR be cited, and lets evidence speak for or against what the FIR says', async () => {
      expect((await call(`${A}/source-links`, { fromFileId: id('bill'), toFileId: id('fir'), kind: 'CITES', reason: 'Names the FIR number' })).status).toBe(201);
      expect((await call(`${A}/source-links`, { fromFileId: id('fir'), toFileId: id('bill'), kind: 'CITES', reason: 'Names the bill' })).status).toBe(201);
      for (const kind of ['SUPPORTS', 'CONTRADICTS']) {
        const { status, body } = await call(`${A}/source-links`, { fromFileId: id('bill'), toFileId: id('fir'), kind, reason: 'The sum in the complaint' });
        expect([kind, status]).toEqual([kind, 201]);
        // The evidence speaks and the FIR does not, whichever came later.
        expect(await db.sourceRelationship.findUnique({ where: { id: body.data.id } })).toMatchObject({ fromVersionId: id('bill'), toVersionId: id('fir') });
      }
    });
  });

  describe('the database, when the code is wrong', () => {
    it('takes no FIR as a source of a finding, and none under a claim', async () => {
      for (const role of ['SUPPORTS', 'CONTRADICTS'] as const) expect(await said(written('fir', 'a', role))).toContain('fir_is_no_proof');
      expect(await said(written('fir', 'a', undefined, 'claim'))).toContain('fir_is_no_proof');
      expect(await said(written('wrong', 'a', 'SUPPORTS'))).toContain('fir_is_no_proof');
    });

    it('takes an FIR as what is being checked, and evidence as before', async () => {
      for (const role of ['SUBJECT', 'CONTEXT'] as const) expect(await said(written('fir', 'a', role))).toBe('accepted');
      for (const use of ['claim', 'observation'] as const) expect(await said(written('bill', 'a', 'SUPPORTS', use))).toBe('accepted');
    });

    it('takes no link in which an FIR speaks for or against a file', async () => {
      for (const kind of ['SUPPORTS', 'CONTRADICTS'] as const) expect(await said(linked('fir', 'bill-2', kind))).toContain('fir_is_no_proof');
      expect(await said(linked('fir', 'bill-2', 'CITES'))).toBe('accepted');
    });

    it('accepts nothing that rests on an FIR, also when it was written before the file turned out to be one', async () => {
      await file('later-fir', 'a', { text: BILL, firStanding: 'SAID_NOT_FIR' });
      const [finding, claim, link] = [await written('later-fir', 'a', 'SUPPORTS'), await written('later-fir', 'a', undefined, 'claim'), await linked('later-fir', 'bill-2', 'SUPPORTS')];
      await db.evidenceFile.update({ where: { id: id('later-fir') }, data: { sourceType: 'FIR' } });
      for (const [column, target] of [['findingId', finding], ['claimId', claim], ['relationshipId', link]] as const) {
        expect(await said(decided(column, target, 'ACCEPTED'))).toContain('fir_is_no_proof');
        expect(await said(decided(column, target, 'DISMISSED'))).toBe('accepted');
      }
    });
  });

  describe('lists and counts', () => {
    beforeAll(async () => {
      await file('b-fir', 'b', { sourceType: 'FIR', text: FORM });
      await file('b-wrong', 'b', { sourceType: 'SOCIAL_MEDIA', text: FORM, processingStatus: 'NEEDS_REVIEW' });
      await file('b-bill', 'b', { text: BILL, firStanding: 'SAID_NOT_FIR' });
      await file('b-untyped-new', 'b', { processingStatus: 'PROCESSING' });
      await db.person.create({ data: { id: id('p'), fullName: 'Asha Rao' } });
      await db.personCase.create({ data: { personId: id('p'), caseId: id('b'), role: 'WITNESS' } });
      await db.personEvidenceMention.createMany({ data: ['b-fir', 'b-bill'].map((name) => ({ personId: id('p'), evidenceFileId: id(name), confidence: 1 })) });
    });
    const B = `/cases/${tag}-b`;
    const names = (rows: Array<{ id: string }>) => rows.map((row) => row.id.replace(`${tag}-`, '')).sort();

    it('keep the FIR out of the evidence and show it apart', async () => {
      const { body } = await call(`/evidence/cases/${id('b')}`);
      expect(names(body.data.items)).toEqual(['b-bill', 'b-untyped-new']);
      expect(names(body.data.firs)).toEqual(['b-fir', 'b-wrong']);
      expect(body.data.firs.find((row: any) => row.id === id('b-wrong')).what).toMatchObject({ kind: 'FIR_SUSPECTED', mayProve: false });
      expect(body.data.items.find((row: any) => row.id === id('b-bill')).what).toEqual({ kind: 'EVIDENCE', checked: true, mayProve: true, question: null, note: null });
      expect(body.data.items.find((row: any) => row.id === id('b-untyped-new')).what).toMatchObject({ kind: 'EVIDENCE', checked: false, mayProve: false });
    });

    it('count evidence without it on the case and on the home screen', async () => {
      expect((await call(`${B}/overview`)).body.data.evidence).toEqual({ total: 2, byStatus: { COMPLETED: 1, PROCESSING: 1 }, fir: 1, looksLikeFir: 1, waiting: 0 });
      const { cases, files } = (await call('/dashboard/summary')).body.data;
      expect(cases.items.find((row: any) => row.id === id('b'))).toMatchObject({ files: 2, firs: 2 });
      expect(files.needsReview).toBe(1); // the table of case a, and not the FIR that waits for a review here
    });

    it('draw no evidence node for it, and name it as the FIR in the sources and in the time line', async () => {
      const chart = (await call(`/graph/${id('b')}/chart`)).body.data;
      expect(names(chart.nodes.filter((node: any) => node.kind === 'evidence'))).toEqual(['b-bill']);
      const { events } = (await call(`${B}/timeline`)).body.data;
      expect(events.map((event: any) => event.title)).toContain('FIR added: b-fir.pdf');
      expect(events.map((event: any) => event.title)).toContain('Evidence added: b-bill.pdf');
    });

    it('add nothing for it to the number of sources of a result', async () => {
      const mixed = await written('b-fir', 'b', 'SUBJECT');
      const { runId } = await db.finding.findUniqueOrThrow({ where: { id: mixed } });
      await db.evidenceVersion.createMany({ data: [{ id: id('b-bill'), caseId: id('b'), sha256: id('b-bill'), documentId: id('b-bill'), version: 1 }] });
      await db.checkRunInput.create({ data: { runId, evidenceVersionId: id('b-bill'), caseId: id('b') } });
      await db.observation.create({ data: { id: id('seen'), caseId: id('b'), runId, evidenceVersionId: id('b-bill'), kind: 'x', rawValue: '1', normalizedValue: '1' } });
      await db.findingSource.create({ data: { caseId: id('b'), findingId: mixed, role: 'SUPPORTS', observationId: id('seen') } });
      expect((await call(`/findings/${mixed}`)).body.data).toMatchObject({ sourceFamilyCount: 1, sourceCount: { files: 1, atMost: 1, independence: 'ONE_SOURCE' } });
    });
  });

  describe('what an officer says about a file that looks like an FIR', () => {
    const C = `/cases/${tag}-c`;
    const answer = (name: string, what: string, over: object = {}, path = C) => call(`${path}/fir/answers`, { evidenceFileId: id(name), answer: what, answersSeen: 0, ...over });
    const asked = async () => (await call(`${C}/fir`)).body.data;
    beforeAll(async () => {
      await file('c-first', 'c', { text: FORM });
      await file('c-other', 'c', { text: FORM });
      await file('c-guide', 'c', { text: `Training guide. ${FORM}`, sourceType: 'SOCIAL_MEDIA' });
      await file('c-scan', 'c');
      await file('c-odd', 'c', { sourceType: 'FIR', text: 'A handwritten complaint that nobody printed as a form' });
    });

    it('is asked for, with the file held out until then', async () => {
      const { current, others, asked: open } = await asked();
      expect(current.id).toBe(id('c-odd'));
      expect(current).toMatchObject({ question: 'NOT_RECOGNISED' });
      expect(others).toEqual([]);
      expect(open.map((row: any) => [row.id.replace(`${tag}-`, ''), row.question]).sort()).toEqual([
        ['c-first', 'LOOKS_LIKE_FIR'], ['c-guide', 'LOOKS_LIKE_FIR'], ['c-other', 'LOOKS_LIKE_FIR'], ['c-scan', 'NOT_CHECKED'],
      ]);
    });

    it('is for officers of the case who may add to it', async () => {
      as('stranger');
      expect([403, 404]).toContain((await answer('c-first', 'THIS_CASE')).status);
      as('viewer');
      expect([403, 404]).toContain((await answer('wrong', 'THIS_CASE', {}, A)).status);
      as('officer');
      expect((await answer('bill', 'THIS_CASE')).status).toBe(404); // a file of case a, asked for through case c
    });

    it('needs a known answer, and a reason for "not an FIR"', async () => {
      expect((await answer('c-guide', 'FORGED')).status).toBe(400);
      expect((await answer('c-guide', 'NOT_FIR')).status).toBe(400);
      expect((await answer('c-guide', 'NOT_FIR', { reason: '   ' })).status).toBe(400);
      expect((await answer('c-guide', 'NOT_FIR', { reason: 'A page of a training guide' })).status).toBe(201);
      expect(await db.evidenceFile.findUnique({ where: { id: id('c-guide') } })).toMatchObject({ sourceType: 'SOCIAL_MEDIA' });
      expect(audited).toContainEqual(expect.objectContaining({
        action: 'WRITE', userId: id('officer'), caseId: id('c'), resourceId: id('c-guide'), metadata: expect.objectContaining({ answer: 'NOT_FIR' }),
      }));
      expect((await call(`${C}/source-links`, { fromFileId: id('c-guide'), toFileId: id('c-other'), kind: 'CITES', reason: 'x' })).status).toBe(201);
    });

    it('is taken once when two officers answer at the same moment', async () => {
      const both = await Promise.all([answer('c-first', 'THIS_CASE'), answer('c-first', 'OTHER_MATTER')]);
      expect(both.map(({ status }) => status).sort()).toEqual([201, 409]);
      expect((await answer('c-first', 'OTHER_MATTER')).status).toBe(409);
      expect((await answer('c-first', 'OTHER_MATTER', { answersSeen: 1 })).status).toBe(201);
    });

    it('leaves an FIR of another matter an FIR: no proof, and never the FIR of this case', async () => {
      const { current, others } = await asked();
      expect(current.id).toBe(id('c-odd'));
      expect(others).toMatchObject([{ id: id('c-first'), ofOtherMatter: true, answers: [{ answer: 'OTHER_MATTER', by: 'Test officer' }, {}] }]);
      expect((await call(`${C}/source-links`, { fromFileId: id('c-first'), toFileId: id('c-guide'), kind: 'SUPPORTS', reason: 'x' })).status).toBe(400);
      expect((await call(`${C}/fir`, { evidenceFileId: id('c-first'), reason: 'By mistake' })).status).toBe(400);
    });

    it('is kept for good, with the kind the file had before and after', async () => {
      const [row] = await (db as any).firAnswer.findMany({ where: { evidenceFileId: id('c-guide') } });
      expect(row).toMatchObject({ number: 1, answer: 'NOT_FIR', reason: 'A page of a training guide', typeBefore: 'SOCIAL_MEDIA', typeAfter: 'SOCIAL_MEDIA', answeredById: id('officer') });
      for (const work of [(db as any).firAnswer.updateMany({ data: { reason: 'x' } }), (db as any).firAnswer.deleteMany({})]) expect(await said(work)).toContain('before_upload_records_stay');
      expect(await said((db as any).firAnswer.create({ data: { caseId: id('c'), evidenceFileId: id('c-other'), number: 1, answer: 'NOT_FIR', reason: ' ', answeredById: id('officer') } }))).toContain('fir_answer_explained');
      expect(await said((db as any).firAnswer.create({ data: { caseId: id('a'), evidenceFileId: id('c-other'), number: 1, answer: 'OTHER_MATTER', answeredById: id('officer') } }))).toMatch(/P2003|foreign key/i);
    });

    it('is not undone when the file is read again', async () => {
      const { checkForFir } = (await import('../../src/evidence/fir-check.js')) as typeof import('../../src/evidence/fir-check.js');
      await checkForFir(id('c-guide'));
      expect((await call(`/evidence/cases/${id('c')}`)).body.data.items.map((row: any) => row.id)).toContain(id('c-guide'));
      // A later reading that finds no title does not clear a file that was seen to be an FIR.
      await db.caseNarrativeEmbedding.updateMany({ where: { evidenceFileId: id('c-other') }, data: { textSnippet: 'nothing' } });
      await checkForFir(id('c-other'));
      expect((await call(`/evidence/cases/${id('c')}`)).body.data.firs.map((row: any) => row.id)).toContain(id('c-other'));
    });

    it('releases a scan nobody could read', async () => {
      const link = () => call(`${C}/source-links`, { fromFileId: id('c-scan'), toFileId: id('c-guide'), kind: 'SUPPORTS', reason: 'x' });
      expect((await link()).status).toBe(400);
      expect((await answer('c-scan', 'NOT_FIR', { reason: 'I opened it: a map drawn by hand' })).status).toBe(201);
      expect((await link()).status).toBe(201);
    });
  });

  describe('an FIR the rules did not recognise', () => {
    it('is no proof before an officer has said what it is, and none after', async () => {
      const E = `/cases/${tag}-e`;
      await file('e-typed', 'e', { text: 'Complaint typed at the station, without the printed form' });
      await file('e-bill', 'e', { text: BILL, firStanding: 'SAID_NOT_FIR' });
      const link = () => call(`${E}/source-links`, { fromFileId: id('e-typed'), toFileId: id('e-bill'), kind: 'SUPPORTS', reason: 'Same sum' });
      const unasked = await link();
      expect([unasked.status, unasked.body.message]).toEqual([400, expect.stringMatching(/Nobody has said/)]);
      expect((await call(`${E}/fir/answers`, { evidenceFileId: id('e-typed'), answer: 'THIS_CASE', answersSeen: 0 })).status).toBe(201);
      expect((await link()).status).toBe(400);
      expect((await call(`${E}/fir`)).body.data.current.id).toBe(id('e-typed'));
      expect((await call(`/evidence/cases/${id('e')}`)).body.data.items.map((row: any) => row.id)).toEqual([id('e-bill')]);
    });
  });

  describe('making an FIR into something else', () => {
    const D = `/cases/${tag}-d`;
    beforeAll(async () => {
      await file('d-fir', 'd', { sourceType: 'FIR', text: FORM });
      await file('d-second', 'd', { sourceType: 'FIR', text: 'A letter that was put in the wrong box' });
    });
    const answer = (name: string, over: object = {}) =>
      call(`${D}/fir/answers`, { evidenceFileId: id(name), answer: 'NOT_FIR', reason: 'It is a letter of the bank', answersSeen: 0, ...over });

    it('is refused for the FIR of the case, by the server and by the database', async () => {
      const { status, body } = await answer('d-fir');
      expect(status).toBe(409);
      expect(body.message).toMatch(/FIR of the case/);
      expect((await answer('d-fir', { answer: 'OTHER_MATTER', reason: undefined })).status).toBe(409);
      expect(await said(db.evidenceFile.update({ where: { id: id('d-fir') }, data: { sourceType: 'BANK_STATEMENT' } }))).toContain('fir_stays_an_fir');
      expect(await db.evidenceFile.findUnique({ where: { id: id('d-fir') } })).toMatchObject({ sourceType: 'FIR' });
    });

    it('is an act of an officer with a reason for another file, and never happens beside it', async () => {
      expect(await said(db.evidenceFile.update({ where: { id: id('d-second') }, data: { sourceType: 'BANK_STATEMENT' } }))).toContain('fir_stays_an_fir');
      expect((await answer('d-second', { sourceType: 'FIR' })).status).toBe(400);
      expect((await answer('d-second', { sourceType: 'BANK_STATEMENT' })).status).toBe(201);
      expect(await db.evidenceFile.findUnique({ where: { id: id('d-second') } })).toMatchObject({ sourceType: 'BANK_STATEMENT' });
      expect(audited).toContainEqual(expect.objectContaining({ resourceId: id('d-second'), metadata: expect.objectContaining({ answer: 'NOT_FIR', typeBefore: 'FIR', typeAfter: 'BANK_STATEMENT' }) }));
    });
  });
}
