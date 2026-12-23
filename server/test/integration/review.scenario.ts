/** A case with invented papers, its officers, and the routes behind a real server. For tests of corrections and of contested results. */
import { afterAll, beforeAll, beforeEach, expect, mock, setDefaultTimeout } from 'bun:test';
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../src/generated/prisma/client.js';
import read from '../fixtures/finance/read-documents.json';
import { fakeSession, serve } from '../helpers/http.js';
import { noStore, otherBytes, workingCopies } from '../helpers/working-copies.js';

export async function reviewScenario(url: string, name: string) {
  // Each test walks through several requests, and each of those reads whole papers.
  setDefaultTimeout(30_000);
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
  const audited: Array<Record<string, any>> = [];
  const record = async (event: Record<string, any>) => void audited.push(event);
  let session = fakeSession({ id: 'nobody', role: 'INSPECTOR' });
  const store = new Map<string, Buffer>();
  /** What the document service answers for these bytes: the words of the file, and those of its picture. */
  const service = new Map<string, object>();
  mock.module('../../src/parsers/pdf/extract-pages.js', () => ({
    extractPages: async () => [],
    readPdf: async (bytes: Buffer) => service.get(bytes.toString())!,
  }));
  mock.module('../../src/lib/db.js', () => ({ default: db }));
  mock.module('../../src/lib/auth.js', () => ({ auth: { api: { getSession: async () => session } } }));
  mock.module('../../src/audit/audit.service.js', () => ({ audit: { record, recordRead: record }, logAuditAction: record }));
  mock.module('../../src/ledger/ledger-client.service.js', () => ({ anchorOnLedger: async () => null }));
  mock.module('../../src/evidence/copies/working-copy.js', () => workingCopies(async (id) => {
    const bytes = store.get(id)!;
    const { sha256Hash } = await db.evidenceFile.findUniqueOrThrow({ where: { id }, select: { sha256Hash: true } });
    return createHash('sha256').update(bytes).digest('hex') === sha256Hash ? bytes : otherBytes();
  }));
  mock.module('../../src/storage/object-store.js', () => ({
    ...noStore,
    downloadAsBuffer: async (key: string) => store.get(key)!,
    downloadStream: async (key: string) => Readable.from([store.get(key)!]),
    uploadStream: async (key: string, body: Readable) => void store.set(key, Buffer.concat(await Array.fromAsync(body as AsyncIterable<Buffer>))),
  }));

  const { financeRouter } = await import('../../src/routes/finance.routes.js');
  const { provenanceRouter } = await import('../../src/routes/provenance.routes.js');
  const { correctionsRouter } = await import('../../src/routes/corrections.routes.js');
  const { caseExportRouter } = await import('../../src/routes/case-export.routes.js');
  const { caseExportDownloadRouter } = await import('../../src/routes/case-export-download.routes.js');
  const { fileChecksRouter } = await import('../../src/routes/file-checks.routes.js');
  const server = serve([['/api', fileChecksRouter], ['/api', financeRouter], ['/api', provenanceRouter], ['/api', correctionsRouter], ['/api/cases', caseExportRouter], ['/api/cases', caseExportDownloadRouter]]);

  const tag = `${name}-${Date.now()}`;
  const PEOPLE = ['officer', 'second', 'viewer', 'stranger'].map((name) => `${tag}-${name}`) as [string, string, string, string];
  const [officer, second, viewer, stranger] = PEOPLE;
  const caseA = `${tag}-a`;
  const as = (id: string, role = 'INSPECTOR') => (session = fakeSession({ id, role, policeStationId: `${tag}-station` }));
  let files = 0;

  async function call(path: string, body?: unknown) {
    const res = await fetch(`${server.url}/api${path}`, body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const bytes = Buffer.from(await res.arrayBuffer());
    return { status: res.status, bytes, body: (res.headers.get('content-type') ?? '').includes('json') ? (JSON.parse(bytes.toString()) as any) : null };
  }
  type Words = Array<{ text: string; x0: number; x1: number; top: number; bottom: number }>;
  /** A PDF whose words are what the document service read. `text` changes the file's own text; the picture shows what was there. */
  async function paper(paperName: keyof typeof read, { text = {}, check = {} }: { text?: Record<string, string>; check?: object } = {}) {
    const id = `${tag}-file-${++files}`;
    const bytes = Buffer.from(`${tag} ${paperName} ${files}`);
    store.set(id, bytes);
    await db.evidenceFile.create({
      data: {
        id, caseId: caseA, originalFileName: `paper-${files}.pdf`, declaredMimeType: 'application/pdf', detectedMimeType: 'application/pdf', sizeBytes: bytes.length, storageKey: id,
        sha256Hash: createHash('sha256').update(bytes).digest('hex'), sha512Hash: id, scanStatus: 'CLEAN', processingStatus: 'COMPLETED', firStanding: 'isFir' in check ? null : 'SAID_NOT_FIR', pageCount: read[paperName].pageCount,
      },
    });
    await db.evidencePage.createMany({
      data: read[paperName].pages.map(({ words, ...page }) => ({
        ...page, evidenceFileId: id, words: (words as Words).map((word) => ({ ...word, text: text[word.text] ?? word.text })),
        textCheck: {
          notCompared: null, same: 3, ...check,
          values: (words as Words).flatMap((word) => (text[word.text] ? [{ kind: 'amount', status: 'different', file: text[word.text], picture: word.text, rect: [word.x0, word.top, word.x1, word.bottom] }] : [])),
        },
      })),
    });
    const reading = (words: Words) => ({ text: words.map((word) => word.text).join(' '), tables: [], words });
    const pages = read[paperName].pages.map(({ words, ...page }) => ({ page, picture: words as Words, file: (words as Words).map((word) => ({ ...word, text: text[word.text] ?? word.text })) }));
    service.set(bytes.toString(), {
      totalPages: read[paperName].pageCount, pages: [], layout: pages.map(({ page, file }) => ({ ...page, words: file })),
      readings: pages.map(({ page, file, picture }) => ({ page: page.page, file: reading(file), picture: reading(picture), notCompared: null })),
    });
    return id;
  }
  async function compare(invoiceFileId: string, sourceFileId: string) {
    const { body } = await call(`/cases/${caseA}/financial-comparisons`, { check: 'INVOICE_TOTAL', invoiceFileId, sourceFileId, rounding: 'EXACT' });
    return body.data;
  }
  /** An invoice and the reply of its supplier, whose origin is on record. */
  async function pair(options: Parameters<typeof paper>[1] = {}) {
    const [invoice, reply] = [await paper('invoice-kt-204', options), await paper('supplier-reply-kt-204')];
    expect((await call(`/cases/${caseA}/evidence/${reply}/authority`, { state: 'AUTHENTICATED', how: 'Called the number in the register' })).status).toBe(201);
    return { invoice, reply, asRead: await compare(invoice, reply) };
  }
  const invoiceClaim = (finding: any) => finding.sources.find((source: any) => source.role === 'SUBJECT').claim;
  const totalPlace = (finding: any) => {
    const { page, rect } = invoiceClaim(finding).observations.find((seen: any) => seen.kind === 'invoice_total').locator;
    return { page, rect };
  };
  const correct = (finding: any, value: string, extra: { place?: object; [key: string]: unknown } = {}) => call(`/claims/${invoiceClaim(finding).id}/corrections`, {
    field: 'total', value, place: extra.place ?? totalPlace(finding), why: 'I read the page myself', expected: null, ...extra,
  });
  const results = async (invoice: string) => {
    const { findings } = (await call(`/cases/${caseA}/findings?method=exact-amounts`)).body.data;
    const mine = findings.filter((finding: any) => finding.run.topic.includes(`${invoice}:`));
    return { asRead: mine.find((finding: any) => finding.basis === 'AS_READ'), corrected: mine.find((finding: any) => finding.basis === 'WITH_CORRECTION') };
  };
  const answer = (id: string, given: 'CONFIRMED' | 'REFUSED', reason = 'I looked at the page too') => call(`/corrections/${id}/second-review`, { answer: given, reason });
  const checks = async (file: string, accepting?: string) => (await call(`/cases/${caseA}/evidence/${file}/checks${accepting ? `?accepting=${accepting}` : ''}`)).body.data;
  /** As an officer accepts on the screen: with the clashes of this result in view. */
  const accept = async (file: string, finding: string, reason: string, expectedReviews = 0) => {
    const seen = (await checks(file, finding)).clashes.filter((clash: any) => clash.results.includes(finding)).map((clash: any) => clash.key);
    return call(`/findings/${finding}/reviews`, { decision: 'ACCEPTED', reason, expectedReviews, clashesSeen: seen });
  };
  const waiting = async () => (await call(`/cases/${caseA}/corrections`)).body.data.waiting as any[];
  /** The rule the database names when it refuses, or null. */
  const refusedBy = async (work: Promise<unknown>) => {
    try {
      await work;
      return null;
    } catch (error) {
      return /second_review_[a-zA-Z_]+|append-only/.exec(`${JSON.stringify(error)} ${(error as Error).message}`)?.[0] ?? 'another reason';
    }
  };

  beforeAll(async () => {
    await db.policeStation.create({ data: { id: `${tag}-station`, name: tag, code: tag, district: 'd', state: 's' } });
    const day = new Date('2026-01-01T00:00:00Z');
    await db.case.create({
      data: { id: caseA, firNumber: tag, firYear: 2026, policeStationId: `${tag}-station`, offenseType: 'CHEATING', narrative: 'scenario', occurredAt: day, registeredAt: day },
    });
    for (const id of PEOPLE) await db.user.create({ data: { id, name: `Test ${id.split('-').at(-1)}`, email: `${id}@example.test`, role: 'SUPERVISOR', policeStationId: `${tag}-station` } });
    await db.caseAssignment.createMany({
      data: [
        { caseId: caseA, userId: officer, role: 'OWNER', grantedById: officer }, { caseId: caseA, userId: second, role: 'OWNER', grantedById: officer },
        { caseId: caseA, userId: viewer, role: 'VIEWER', grantedById: officer },
      ],
    });
  });

  afterAll(async () => {
    server.close();
    await db.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`SET LOCAL session_replication_role = replica`);
      await tx.$executeRawUnsafe(`DELETE FROM "evidence_page" WHERE "evidenceFileId" LIKE $1`, `${tag}%`);
      for (const table of ['package_release', 'upload_receipt', 'expert_opinion', 'fir_answer', 'second_review', 'review_event', 'finding_source', 'finding', 'claim_observation', 'claim', 'observation', 'check_run_input', 'check_run', 'case_export', 'evidence_version', 'evidence_file', 'case_assignment', 'person_case']) {
        await tx.$executeRawUnsafe(`DELETE FROM "${table}" WHERE "caseId" = $1`, caseA);
      }
      for (const [table, column] of [['emergency_block', 'userId'], ['audit_log', 'userId'], ['invited_user', 'invitedById']]) await tx.$executeRawUnsafe(`DELETE FROM "${table}" WHERE "${column}" = ANY($1)`, PEOPLE);
    });
    await db.person.deleteMany({ where: { id: `${tag}-person` } });
    await db.case.deleteMany({ where: { id: caseA } });
    await db.user.deleteMany({ where: { id: { in: PEOPLE } } });
    await db.policeStation.deleteMany({ where: { code: tag } });
    await db.$disconnect();
  });

  beforeEach(() => {
    as(officer);
    audited.length = 0;
  });

  return { db, audited, store, tag, officer, second, viewer, stranger, caseA, as, call, paper, compare, pair, invoiceClaim, totalPlace, correct, results, answer, checks, accept, waiting, refusedBy };
}
