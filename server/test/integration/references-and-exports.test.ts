/** Needs a Postgres with the migrations applied: set PGVECTOR_TEST_URL. Its own rows are removed at the end. */
import { afterAll, beforeAll, beforeEach, describe, expect, it, mock } from 'bun:test';
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../src/generated/prisma/client.js';
import read from '../fixtures/finance/read-documents.json';
import reports from '../fixtures/references/signature-reports.json';
import { secretsIn, unzip } from '../helpers/archive.js';
import { fakeSession, serve } from '../helpers/http.js';
import { noStore, workingCopies } from '../helpers/working-copies.js';

const url = Bun.env.PGVECTOR_TEST_URL;

if (!url) {
  describe.skip('Authorised references and approved exports (set PGVECTOR_TEST_URL)', () => {
    it('runs against a real Postgres', () => {});
  });
} else {
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
  const audited: Array<Record<string, any>> = [];
  const record = async (event: Record<string, any>) => void audited.push(event);
  let session = fakeSession({ id: 'nobody', role: 'INSPECTOR' });
  const store = new Map<string, Buffer>();
  let answer: () => Response;

  const realEnv = (await import('../../src/env.js')).env;
  mock.module('../../src/env.js', () => ({ env: new Proxy(realEnv, { get: (env, key) => (key === 'DOCUMENT_ANALYSIS_SERVICE_URL' ? 'http://127.0.0.1:9' : env[key as keyof typeof env]) }) }));
  mock.module('../../src/lib/db.js', () => ({ default: db }));
  mock.module('../../src/lib/auth.js', () => ({ auth: { api: { getSession: async () => session } } }));
  mock.module('../../src/audit/audit.service.js', () => ({ audit: { record, recordRead: record }, logAuditAction: record }));
  mock.module('../../src/ledger/ledger-client.service.js', () => ({ anchorOnLedger: async () => null }));
  mock.module('../../src/evidence/copies/working-copy.js', () => workingCopies((id) => store.get(id)!));
  mock.module('../../src/storage/object-store.js', () => ({
    ...noStore,
    downloadAsBuffer: async (key: string) => store.get(key)!,
    downloadStream: async (key: string) => Readable.from([store.get(key)!]),
    uploadStream: async (key: string, body: Readable) => void store.set(key, Buffer.concat(await Array.fromAsync(body as AsyncIterable<Buffer>))),
  }));
  // Stands in for the document service. Its answers are real ones about an invented TEST certificate.
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (to: string | URL, init?: RequestInit) => (String(to).endsWith('/pdf-signatures') ? answer() : realFetch(to, init))) as typeof fetch;

  const { recordAuthority } = await import('../../src/finance/authority.service.js');
  const { financeRouter } = await import('../../src/routes/finance.routes.js');
  const { referencesRouter } = await import('../../src/routes/references.routes.js');
  const { provenanceRouter } = await import('../../src/routes/provenance.routes.js');
  const { caseExportRouter } = await import('../../src/routes/case-export.routes.js');
  const { caseExportDownloadRouter } = await import('../../src/routes/case-export-download.routes.js');
  const server = serve([['/api', referencesRouter], ['/api', provenanceRouter], ['/api', financeRouter], ['/api/cases', caseExportRouter], ['/api/cases', caseExportDownloadRouter]]);

  const tag = `reference-${Date.now()}`;
  const [caseA, caseB, officer, viewer, stranger, second] = ['a', 'b', 'officer', 'viewer', 'stranger', 'second'].map((name) => `${tag}-${name}`) as [string, string, string, string, string, string];
  const as = (id: string, role = 'INSPECTOR') => (session = fakeSession({ id, role, policeStationId: `${tag}-station` }));
  let files = 0;

  async function call(path: string, body?: unknown) {
    const res = await realFetch(`${server.url}/api${path}`, body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const bytes = Buffer.from(await res.arrayBuffer());
    return { status: res.status, bytes, body: (res.headers.get('content-type') ?? '').includes('json') ? (JSON.parse(bytes.toString()) as any) : null };
  }
  /** One page with these lines. */
  function pdf(lines: string[], caseId = caseA) {
    const words = lines.flatMap((line, y) => line.split(' ').map((text, x) => ({ text, x0: 50 + x * 60, x1: 100 + x * 60, top: 50 + y * 20, bottom: 62 + y * 20 })));
    return paper([{ page: 1, width: 595, height: 842, rotation: 0, words }], caseId);
  }
  /** A PDF with what the document service read from its pages. */
  async function paper(pages: Array<{ page: number; width: number; height: number; rotation: number; words: object[] }>, caseId = caseA) {
    const id = `${tag}-file-${++files}`;
    const bytes = Buffer.from(`${id} ${JSON.stringify(pages)}`);
    store.set(id, bytes);
    const sha256Hash = createHash('sha256').update(bytes).digest('hex');
    await db.evidenceFile.create({
      data: {
        id, caseId, originalFileName: `paper-${files}.pdf`, declaredMimeType: 'application/pdf', detectedMimeType: 'application/pdf', sizeBytes: bytes.length,
        storageKey: id, sha256Hash, sha512Hash: id, scanStatus: 'CLEAN', processingStatus: 'COMPLETED', firStanding: 'SAID_NOT_FIR', scanEngine: 'stand-in, not a real virus scanner', pageCount: pages.length,
      },
    });
    await db.evidencePage.createMany({ data: pages.map((page) => ({ ...page, evidenceFileId: id, textCheck: { values: [] } })) });
    return { id, sha256Hash };
  }
  /** The document service looks at the stored bytes, so its answer has to name their fingerprint. */
  const signed = (name: keyof typeof reports, sha256: string) => (answer = () => Response.json({ ...reports[name], sha256 }));
  const SOURCE = { agency: 'Invented Passport Office', authorisedBy: 'Test Officer, District Office', authorityReference: 'Letter TEST/7', receivedHow: 'By post, sealed', receivedOn: '2026-12-01' };
  const COVERS = [{ field: 'Passport no', value: 'T0000001', page: 1 }, { field: 'Date of issue', value: '05/01/2026' }];
  const record_ = (evidenceFileId: string, extra: object = {}, caseId = caseA) => call(`/cases/${caseId}/authorised-references`, { evidenceFileId, ...SOURCE, covers: COVERS, ...extra });
  const compare = (referenceFileId: string, subjectFileId: string, fields: object[]) => call(`/cases/${caseA}/reference-checks`, { referenceFileId, subjectFileId, fields });
  const results = (findings: any[]) => Object.fromEntries(findings.map(({ scope, outcome, detail }) => [scope.field, [detail.state, outcome, ...detail.reasons.map((reason: any) => reason.code)]]));
  const certificate = () => pdf(['Passport no T0000001', 'Date of issue 05/01/2026']);
  const application = () => pdf(['Passport no T0000001', 'Date of issue 06/01/2026', 'Address 12 Invented Road']);
  const FIELDS = [{ field: 'Passport No.', value: 'T0000001' }, { field: 'Date of issue', value: '06/01/2026' }, { field: 'Address', value: '12 Invented Road' }];

  beforeAll(async () => {
    await db.policeStation.create({ data: { id: `${tag}-station`, name: tag, code: tag, district: 'd', state: 's' } });
    const day = new Date('2026-01-01T00:00:00Z');
    for (const id of [caseA, caseB]) {
      await db.case.create({
        data: { id, firNumber: id, firYear: 2026, policeStationId: `${tag}-station`, offenseType: 'CHEATING', narrative: 'scenario', occurredAt: day, registeredAt: day, classification: 'SENSITIVE' },
      });
    }
    for (const id of [officer, viewer, stranger, second]) {
      await db.user.create({ data: { id, name: `Test ${id.split('-').at(-1)}`, email: `${id}@example.test`, role: 'SUPERVISOR', policeStationId: `${tag}-station` } });
    }
    await db.caseAssignment.createMany({
      data: [
        { caseId: caseA, userId: officer, role: 'OWNER', grantedById: officer }, { caseId: caseA, userId: viewer, role: 'VIEWER', grantedById: officer },
        { caseId: caseA, userId: second, role: 'OWNER', grantedById: officer }, { caseId: caseB, userId: stranger, role: 'OWNER', grantedById: officer },
      ],
    });
  });

  afterAll(async () => {
    server.close();
    globalThis.fetch = realFetch;
    await db.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`SET LOCAL session_replication_role = replica`);
      await tx.$executeRawUnsafe(`DELETE FROM "evidence_page" WHERE "evidenceFileId" LIKE $1`, `${tag}%`);
      for (const table of ['review_event', 'finding_source', 'finding', 'claim_observation', 'claim', 'observation', 'check_run_input', 'check_run', 'case_export', 'evidence_version', 'evidence_file', 'case_assignment', 'person_case']) {
        await tx.$executeRawUnsafe(`DELETE FROM "${table}" WHERE "caseId" IN ($1, $2)`, caseA, caseB);
      }
    });
    await db.person.deleteMany({ where: { id: `${tag}-person` } });
    await db.case.deleteMany({ where: { id: { in: [caseA, caseB] } } });
    await db.user.deleteMany({ where: { id: { in: [officer, viewer, stranger, second] } } });
    await db.policeStation.deleteMany({ where: { code: tag } });
    await db.$disconnect();
  });

  beforeEach(() => {
    as(officer);
    audited.length = 0;
    answer = () => { throw new Error('connection refused'); };
  });

  describe('an answer of an agency that an officer brings in', () => {
    it('is kept with who authorised it, where it came from, its fingerprint and what it covers', async () => {
      const { id, sha256Hash } = await certificate();
      const { status, body } = await record_(id, { statedSha256: sha256Hash.toUpperCase(), covers: [...COVERS, { field: 'Name', value: 'INVENTED HOLDER' }] });
      expect(status).toBe(201);
      expect(body.data).toMatchObject({
        ...SOURCE, evidenceFileId: id, sha256: sha256Hash, hashStatedByAgency: true, recordedBy: 'Test officer',
        covers: [{ field: 'Date of issue', page: 1, foundInFile: true }, { field: 'Name', page: null, foundInFile: false }, { field: 'Passport no', value: 'T0000001', page: 1, foundInFile: true }],
      });
      expect(audited).toContainEqual(expect.objectContaining({ userId: officer, caseId: caseA }));
      expect((await call(`/cases/${caseA}/authorised-references`)).body.data.map((one: any) => one.evidenceFileId)).toContain(id);
      const { claims } = (await call(`/cases/${caseA}/claims?kind=reference_field`)).body.data;
      expect(claims.find((claim: any) => claim.scope.field === 'Passport no').observations[0].locator).toMatchObject({ evidenceFileId: id, page: 1, rect: [170, 50, 220, 62] });
    });

    it('is refused when the file is another one than the agency described, or no file of this case', async () => {
      const { id } = await certificate();
      expect((await record_(id, { statedSha256: '0'.repeat(64) })).status).toBe(409);
      const other = await pdf(['Passport no T0000001'], caseB);
      expect((await record_(other.id)).status).toBe(404);
      expect((await record_(id, { covers: [COVERS[0], { field: 'passport NO.', value: 'x' }] })).status).toBe(400);
      expect(await db.checkRun.count({ where: { topic: { in: [`authorised-reference:${id}`, `authorised-reference:${other.id}`] } } })).toBe(0);
    });

    it('is written only by officers who may change the case', async () => {
      const { id } = await certificate();
      as(viewer);
      expect((await record_(id)).status).toBe(403);
      as(stranger);
      expect((await record_(id)).status).toBe(403);
      expect((await call(`/cases/${caseA}/authorised-references`)).status).toBe(403);
      expect((await compare(id, id, FIELDS)).status).toBe(403);
    });
  });

  describe('a file beside the TEST certificate', () => {
    it('has one result for each field, and "not covered" is none of the matches', async () => {
      const [reference, subject] = [await certificate(), await application()];
      await record_(reference.id);
      signed('confirmed', reference.sha256Hash);
      const { status, body } = await compare(reference.id, subject.id, FIELDS);
      expect(status).toBe(201);
      expect(results(body.data)).toEqual({ 'Passport No.': ['MATCHES', 'SUPPORTED'], 'Date of issue': ['DIFFERS', 'CONTRADICTED'], Address: ['NOT_COVERED', 'UNVERIFIED'] });
      const match = body.data.find((finding: any) => finding.outcome === 'SUPPORTED');
      expect(match.detail).toMatchObject({ reference: { test: true, agency: SOURCE.agency, authorisedBy: SOURCE.authorisedBy }, says: expect.stringContaining('TEST'), limits: expect.arrayContaining([expect.stringContaining('no connection')]) });
      expect(match.sources.map((source: any) => source.role).sort()).toEqual(['SUBJECT', 'SUPPORTS']);
    });

    it('gives the same result for the same input, and a new one when the answer about the issuer changes', async () => {
      const [reference, subject] = [await certificate(), await application()];
      await record_(reference.id);
      signed('confirmed', reference.sha256Hash);
      const first = (await compare(reference.id, subject.id, FIELDS)).body.data;
      const again = await compare(reference.id, subject.id, FIELDS);
      expect(again.status).toBe(200);
      expect(again.body.data).toEqual(first);
      signed('cancelled', reference.sha256Hash);
      const later = await compare(reference.id, subject.id, FIELDS);
      expect(later.status).toBe(201);
      expect(results(later.body.data)['Passport No.']).toEqual(['MATCHES', 'INCONCLUSIVE', 'CANCELLED']);
    });

    it('is inconclusive when the check, the issuer or the list of cancelled certificates cannot be reached', async () => {
      const [reference, subject] = [await certificate(), await application()];
      await record_(reference.id);
      const outcome = async () => results((await compare(reference.id, subject.id, FIELDS)).body.data);
      expect(await outcome()).toEqual({
        'Passport No.': ['MATCHES', 'INCONCLUSIVE', 'NOT_CHECKED'], 'Date of issue': ['DIFFERS', 'INCONCLUSIVE', 'NOT_CHECKED'], Address: ['NOT_COVERED', 'UNVERIFIED'],
      });
      for (const [name, reason] of [['noTrustData', 'NO_TRUST_DATA'], ['unknownIssuer', 'ISSUER_UNKNOWN'], ['noCancellationList', 'CANCELLATION_UNKNOWN']] as const) {
        signed(name, reference.sha256Hash);
        expect((await outcome())['Passport No.']).toEqual(['MATCHES', 'INCONCLUSIVE', reason]);
      }
      signed('unsigned', reference.sha256Hash);
      expect((await outcome())['Passport No.']).toEqual(['MATCHES', 'UNVERIFIED', 'NOT_SIGNED']);
    });

    it('needs a recorded reference first', async () => {
      const [reference, subject] = [await certificate(), await application()];
      expect((await compare(reference.id, subject.id, FIELDS)).status).toBe(409);
    });
  });

  describe('an export of a SENSITIVE case', () => {
    /** The rule the database names when it refuses, or null. */
    const refusedBy = async (work: Promise<unknown>) => {
      try {
        await work;
        return null;
      } catch (error) {
        return /case_export_[a-z_]+/.exec(`${JSON.stringify(error)} ${(error as Error).message}`)?.[0] ?? 'another reason';
      }
    };
    const NAME = 'Sunita Deshmukh';
    beforeAll(async () => {
      await db.person.create({ data: { id: `${tag}-person`, fullName: NAME } });
      await db.personCase.create({ data: { caseId: caseA, personId: `${tag}-person`, role: 'VICTIM', sensitivity: 'VICTIM_SEXUAL_OFFENCE' } });
    });
    const row = { caseId: caseA, exportedById: officer, filters: {}, needsApproval: true, reason: 'For the court' };

    it('cannot be stored as built without the approval of somebody else, whatever the program does', async () => {
      const approved = { approvedById: second, approvedAt: new Date() };
      expect(await refusedBy(db.caseExport.create({ data: { ...row, status: 'COMPLETED', storageKey: 'k' } }))).toBe('case_export_approved_before_built');
      expect(await refusedBy(db.caseExport.create({ data: { ...row, status: 'BUILDING' } }))).toBe('case_export_approved_before_built');
      expect(await refusedBy(db.caseExport.create({ data: { ...row, status: 'AWAITING_APPROVAL', storageKey: 'k' } }))).toBe('case_export_approved_before_built');
      expect(await refusedBy(db.caseExport.create({ data: { ...row, ...approved, approvedById: officer, status: 'BUILDING' } }))).toBe('case_export_somebody_else_approves');
      expect(await refusedBy(db.caseExport.create({ data: { ...row, reason: null, status: 'AWAITING_APPROVAL' } }))).toBe('case_export_says_why');
      expect(await refusedBy(db.caseExport.create({ data: { ...row, ...approved, status: 'BUILDING' } }))).toBeNull();
    });

    it('carries the results of amounts and references with places, decisions and what was left out, without the protected name', async () => {
      const [invoice, reply, reference, subject] = [await paper(read['invoice-r17'].pages), await paper(read['supplier-reply-r17'].pages), await certificate(), await application()];
      const amounts = () => call(`/cases/${caseA}/financial-comparisons`, { check: 'INVOICE_TOTAL', invoiceFileId: invoice.id, sourceFileId: reply.id });
      const before = (await amounts()).body.data;
      await recordAuthority({ caseId: caseA, evidenceFileId: reply.id, state: 'AUTHENTICATED', how: `Called ${NAME}`, officerId: officer, method: 'TEST_DOUBLE' });
      const after = (await amounts()).body.data;
      expect((await call(`/findings/${after.id}/reviews`, { decision: 'ACCEPTED', reason: `${NAME} read both pages`, expectedReviews: 0 })).status).toBe(201);
      await record_(reference.id);
      signed('confirmed', reference.sha256Hash);
      await compare(reference.id, subject.id, FIELDS);

      as(officer, 'SUPERVISOR');
      const asked = await call(`/cases/${caseA}/export`, { filters: { evidenceIds: [invoice, reply, reference, subject].map(({ id }) => id) }, reason: 'Asked for by the court' });
      const path = `/cases/${caseA}/export/${asked.body.data.id}`;
      as(second, 'SUPERVISOR');
      expect((await call(`${path}/approve`, {})).status).toBe(200);
      as(officer, 'SUPERVISOR');
      const made = await call(`${path}/download`);
      expect(await secretsIn(made.bytes, ['Sunita', 'Deshmukh'])).toEqual([]);

      const entries = await unzip(made.bytes);
      const [manifest, packaged] = ['manifest.json', 'comparisons.json'].map((name) => JSON.parse(entries.get(name)!.toString()));
      expect(manifest.comparisons).toMatchObject({ count: 5, sha256: createHash('sha256').update(entries.get('comparisons.json')!).digest('hex') });
      expect(manifest.files.map((file: any) => file.virusScanner)).toEqual(Array(4).fill('stand-in, not a real virus scanner'));
      const found = (id: string) => packaged.findings.find((finding: any) => finding.id === id);
      expect(found(before.id)).toMatchObject({ outcome: 'UNVERIFIED', replaced: true });
      expect(found(after.id)).toMatchObject({
        title: 'Total of invoice R17, revision 2, Delta Paper Works', outcome: 'CONTRADICTED', ruleId: 'FIN-INVOICE-TOTAL', ruleVersion: '2', replaced: false,
        calculation: 'INR 85,000.00 - INR 25,000.00 = INR 60,000.00', nextStep: expect.stringContaining('An officer has decided'), origin: { state: 'AUTHENTICATED', method: 'test-double-not-a-real-check', statement: 'Called [Protected person 1]', recordedBy: 'Test officer' },
        decisions: [{ decision: 'ACCEPTED', reason: '[Protected person 1] read both pages', by: 'Test officer' }],
      });
      expect(found(after.id).sources).toContainEqual(expect.objectContaining({ value: expect.stringContaining('85,000.00'), place: 'page 2', sha256: invoice.sha256Hash }));
      expect(found(after.id).conflicts.length).toBeGreaterThan(0);
      const fields = packaged.findings.filter((finding: any) => finding.reference);
      expect(fields.map(({ title, outcome }: any) => [title, outcome]).sort()).toEqual([
        ['Field "Address" beside the answer of Invented Passport Office', 'UNVERIFIED'], ['Field "Date of issue" beside the answer of Invented Passport Office', 'CONTRADICTED'],
        ['Field "Passport No." beside the answer of Invented Passport Office', 'SUPPORTED'],
      ]);
      for (const field of fields) expect(field).toMatchObject({ reference: { test: true }, says: expect.any(String), limits: expect.arrayContaining([expect.stringContaining('no connection')]), nextStep: expect.any(String) });
    });

    it('goes from the request to the download, without the protected name, and stops when the right is withdrawn', async () => {
      const note = Buffer.from(`${NAME} was asked. The van was white.`);
      const id = `${tag}-note`;
      store.set(id, note);
      await db.evidenceFile.create({
        data: {
          id, caseId: caseA, originalFileName: `statement of ${NAME}.txt`, declaredMimeType: 'text/plain', detectedMimeType: 'text/plain', sizeBytes: note.length, storageKey: id,
          sha256Hash: createHash('sha256').update(note).digest('hex'), sha512Hash: id, scanStatus: 'CLEAN', processingStatus: 'COMPLETED',
        },
      });

      as(officer, 'SUPERVISOR');
      const asked = await call(`/cases/${caseA}/export`, { filters: { evidenceIds: [id] }, reason: 'Asked for by the court' });
      expect(asked.status).toBe(201);
      const path = `/cases/${caseA}/export/${asked.body.data.id}`;
      expect((await call(`${path}/approve`, {})).status).toBe(403);
      expect((await call(`${path}/download`)).status).toBe(404);
      as(second, 'SUPERVISOR');
      expect((await call(`${path}/approve`, {})).status).toBe(200);
      expect((await call(`${path}/download`)).status).toBe(409);

      as(officer, 'SUPERVISOR');
      const made = await call(`${path}/download`);
      expect(made.status).toBe(200);
      expect(await secretsIn(made.bytes, ['Sunita', 'Deshmukh'])).toEqual([]);
      expect(await secretsIn(made.bytes, ['The van was white'])).not.toEqual([]);

      await db.caseAssignment.updateMany({ where: { caseId: caseA, userId: officer }, data: { revokedAt: new Date() } });
      await db.user.update({ where: { id: officer }, data: { policeStationId: null } });
      session = fakeSession({ id: officer, role: 'SUPERVISOR' });
      expect((await call(`${path}/download`)).status).toBe(403);
    });
  });
}
