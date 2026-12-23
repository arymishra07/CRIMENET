/** Needs a Postgres with the migrations applied: set PGVECTOR_TEST_URL. Its own rows are removed at the end. */
import { afterAll, beforeAll, beforeEach, describe, expect, it, mock } from 'bun:test';
import { createHash } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../src/generated/prisma/client.js';
import read from '../fixtures/finance/read-documents.json';
import { fakeSession, serve } from '../helpers/http.js';
import { noStore, otherBytes, workingCopies } from '../helpers/working-copies.js';

const url = Bun.env.PGVECTOR_TEST_URL;

if (!url) {
  describe.skip('Financial comparisons of a case (set PGVECTOR_TEST_URL)', () => {
    it('runs against a real Postgres', () => {});
  });
} else {
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
  const audited: Array<Record<string, any>> = [];
  const record = async (event: Record<string, any>) => void audited.push(event);
  let session = fakeSession({ id: 'nobody', role: 'INSPECTOR' });
  const store = new Map<string, Buffer>();
  let storeIsDown = false;
  mock.module('../../src/lib/db.js', () => ({ default: db }));
  mock.module('../../src/lib/auth.js', () => ({ auth: { api: { getSession: async () => session } } }));
  mock.module('../../src/audit/audit.service.js', () => ({ audit: { record, recordRead: record }, logAuditAction: record }));
  mock.module('../../src/storage/object-store.js', () => noStore);
  mock.module('../../src/evidence/copies/working-copy.js', () => workingCopies(async (id) => {
    if (storeIsDown) throw new Error('connection refused');
    const bytes = store.get(id)!;
    const { sha256Hash } = await db.evidenceFile.findUniqueOrThrow({ where: { id } });
    return createHash('sha256').update(bytes).digest('hex') === sha256Hash ? bytes : otherBytes();
  }));

  const { recordAuthority } = await import('../../src/finance/authority.service.js');
  const { recordOn, runNow } = await import('../../src/finance/finance-run.js');
  const { financeRouter } = await import('../../src/routes/finance.routes.js');
  const { provenanceRouter } = await import('../../src/routes/provenance.routes.js');
  const server = serve([['/api', financeRouter], ['/api', provenanceRouter]]);

  const tag = `finance-${Date.now()}`;
  const [caseA, caseB, officer, viewer, stranger] = ['a', 'b', 'officer', 'viewer', 'stranger'].map((name) => `${tag}-${name}`) as [string, string, string, string, string];
  const as = (id: string) => (session = fakeSession({ id, role: 'INSPECTOR', policeStationId: `${tag}-station` }));
  let files = 0;

  async function call(path: string, body?: unknown) {
    const res = await fetch(`${server.url}/api${path}`, body === undefined
      ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { status: res.status, body: (await res.json()) as any };
  }

  async function newFile(caseId: string, mime: string, bytes: Buffer, extra: object = {}) {
    const id = `${tag}-file-${++files}`;
    store.set(id, bytes);
    await db.evidenceFile.create({
      data: {
        id, caseId, originalFileName: 'scan0001.pdf', declaredMimeType: mime, detectedMimeType: mime, sizeBytes: bytes.length, storageKey: id,
        sha256Hash: createHash('sha256').update(bytes).digest('hex'), sha512Hash: id, scanStatus: 'CLEAN', processingStatus: 'COMPLETED', firStanding: 'SAID_NOT_FIR', ...extra,
      },
    });
    return id;
  }
  /** A PDF whose words are what the document service read from the invented file of that name. */
  async function paper(name: keyof typeof read, { caseId = caseA, replace = {}, extra = {} }: { caseId?: string; replace?: Record<string, string>; extra?: object } = {}) {
    const { pageCount, pages } = read[name];
    const id = await newFile(caseId, 'application/pdf', Buffer.from(`${tag} ${name} ${files}`), { pageCount, ...extra });
    await db.evidencePage.createMany({
      data: pages.map(({ words, ...page }) => ({ ...page, evidenceFileId: id, words: words.map((word) => ({ ...word, text: replace[word.text] ?? word.text })) })),
    });
    return id;
  }
  const compare = (invoiceFileId: string, sourceFileId: string, extra: object = {}, caseId = caseA) =>
    call(`/cases/${caseId}/financial-comparisons`, { check: 'INVOICE_TOTAL', invoiceFileId, sourceFileId, ...extra });
  /** Stands in for an outside check that does not exist here; stored as such. */
  const testDouble = (evidenceFileId: string, state: 'AUTHENTICATED' | 'NOT_CONFIRMED' | 'UNAVAILABLE' = 'AUTHENTICATED') =>
    recordAuthority({ caseId: caseA, evidenceFileId, state, how: 'Answer of a local stand-in, no real check', officerId: officer, method: 'TEST_DOUBLE' });
  const counts = async () => Promise.all([db.checkRun.count(), db.observation.count(), db.claim.count(), db.finding.count()]);

  beforeAll(async () => {
    await db.policeStation.create({ data: { id: `${tag}-station`, name: tag, code: tag, district: 'd', state: 's' } });
    const day = new Date('2026-01-01T00:00:00Z');
    for (const id of [caseA, caseB]) {
      await db.case.create({
        data: { id, firNumber: id, firYear: 2026, policeStationId: `${tag}-station`, offenseType: 'CHEATING', narrative: 'scenario', occurredAt: day, registeredAt: day },
      });
    }
    for (const id of [officer, viewer, stranger]) await db.user.create({ data: { id, name: `Test ${id.split('-').at(-1)}`, email: `${id}@example.test` } });
    await db.caseAssignment.createMany({
      data: [
        { caseId: caseA, userId: officer, role: 'OWNER', grantedById: officer }, { caseId: caseA, userId: viewer, role: 'VIEWER', grantedById: officer },
        { caseId: caseB, userId: stranger, role: 'OWNER', grantedById: officer },
      ],
    });
  });

  afterAll(async () => {
    server.close();
    await db.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`SET LOCAL session_replication_role = replica`);
      await tx.$executeRawUnsafe(`DELETE FROM "evidence_page" WHERE "evidenceFileId" LIKE $1`, `${tag}%`);
      for (const table of ['review_event', 'finding_source', 'finding', 'claim_observation', 'claim', 'observation', 'check_run_input', 'check_run', 'evidence_version', 'evidence_file', 'case_assignment', 'person_case']) {
        await tx.$executeRawUnsafe(`DELETE FROM "${table}" WHERE "caseId" IN ($1, $2)`, caseA, caseB);
      }
    });
    await db.person.deleteMany({ where: { id: `${tag}-person` } });
    await db.case.deleteMany({ where: { id: { in: [caseA, caseB] } } });
    await db.user.deleteMany({ where: { id: { in: [officer, viewer, stranger] } } });
    await db.policeStation.deleteMany({ where: { code: tag } });
    await db.$disconnect();
  });

  beforeEach(() => {
    as(officer);
    storeIsDown = false;
    audited.length = 0;
  });

  describe('invoice R17 revision 2 against the reply of its supplier', () => {
    it('is unverified until the origin of the reply is on record, and then contradicted, with both places and the calculation', async () => {
      const [invoice, reply] = [await paper('invoice-r17'), await paper('supplier-reply-r17')];
      const before = await compare(invoice, reply);
      expect(before.status).toBe(201);
      expect(before.body.data).toMatchObject({ outcome: 'UNVERIFIED', detail: { reasons: [{ code: 'AUTHORITY_NOT_RECORDED' }], authority: null } });

      await testDouble(reply);
      const { status, body: { data } } = await compare(invoice, reply);
      expect(status).toBe(201);
      expect(data).toMatchObject({
        caseId: caseA, ruleId: 'FIN-INVOICE-TOTAL', outcome: 'CONTRADICTED', scope: { invoiceId: 'R17', revision: '2', currency: 'INR', taxScope: 'INCLUSIVE' },
        detail: {
          rule: { id: 'FIN-INVOICE-TOTAL', version: '2' }, rounding: 'EXACT', reasons: [],
          arithmetic: { operation: 'INR 85,000.00 - INR 25,000.00 = INR 60,000.00', difference: { minor: '6000000', text: 'INR 60,000.00' } },
          authority: { state: 'AUTHENTICATED', method: 'test-double-not-a-real-check', recordedBy: 'Test officer' },
        },
        sourceFamilyCount: 2, sourcesReplaced: false, run: { version: 2, replaced: false },
      });
      const total = (role: string) => {
        const { claim } = data.sources.find((source: any) => source.role === role);
        return { value: claim.normalizedValue, unit: claim.unit, ...claim.observations.find((o: any) => o.kind === claim.kind) };
      };
      expect(total('SUBJECT')).toMatchObject({ value: '85000.00', unit: 'INR', rawValue: 'INR 85,000.00', locator: { evidenceFileId: invoice, kind: 'page', page: 2 } });
      expect(total('CONTRADICTS')).toMatchObject({ value: '25000.00', rawValue: 'INR 25,000.00', locator: { evidenceFileId: reply, kind: 'page', page: 1 } });
      expect(total('CONTRADICTS').locator.rect).toHaveLength(4);

      const listed = await call(`/cases/${caseA}/findings?method=exact-amounts`);
      expect(listed.body.data.findings.map((finding: any) => finding.id)).toContain(data.id);
      expect(listed.body.data.findings.map((finding: any) => finding.id)).not.toContain(before.body.data.id);
    });

    it('is not decided by a payment or by a reply without a sum', async () => {
      const invoice = await paper('invoice-r17');
      expect((await compare(invoice, await paper('payment-r17'))).body.data).toMatchObject({ outcome: 'INCONCLUSIVE', detail: { reasons: [{ code: 'OTHER_MEANING' }] } });
      const reference = await paper('supplier-reply-r17-reference-only');
      await testDouble(reference);
      expect((await compare(invoice, reference)).body.data).toMatchObject({ outcome: 'INCONCLUSIVE', detail: { arithmetic: null } });
    });

    it('is not decided when the last page of the invoice is missing', async () => {
      const [invoice, reply] = [await paper('invoice-r17', { extra: { pageCount: 1 } }), await paper('supplier-reply-r17')];
      await db.evidencePage.delete({ where: { evidenceFileId_page: { evidenceFileId: invoice, page: 2 } } });
      await testDouble(reply);
      const { body: { data } } = await compare(invoice, reply);
      expect(data.outcome).toBe('INCONCLUSIVE');
      expect(data.detail.reasons.map((reason: any) => reason.code)).toContain('PAGES_MISSING');
    });
  });

  it('never contradicts with a page that was read from its picture, or that shows something else than its text', async () => {
    const same = { notCompared: null, same: 4, values: [] };
    const differs = { kind: 'amount', status: 'different', file: '25,000.00', picture: '85,000.00', rect: null };
    for (const [textCheck, outcome] of [
      [{ notCompared: 'no_text', fromPicture: true, same: 0, values: [] }, 'INCONCLUSIVE'],
      [{ ...same, fromPicture: true }, 'INCONCLUSIVE'],
      [{ ...same, values: [differs] }, 'INCONCLUSIVE'],
      // A sum in the text that the page does not show, and one on the page that the text leaves out.
      [{ ...same, values: [{ ...differs, status: 'file_only', picture: null }] }, 'INCONCLUSIVE'],
      [{ ...same, values: [{ ...differs, status: 'picture_only', file: null }] }, 'INCONCLUSIVE'],
      // Nobody compared the page with its picture: what the text says may not be what is printed.
      [{ notCompared: 'time', same: 0, values: [] }, 'INCONCLUSIVE'],
      [same, 'CONTRADICTED'],
    ] as const) {
      const [invoice, reply] = [await paper('invoice-r17'), await paper('supplier-reply-r17')];
      await db.evidencePage.updateMany({ where: { evidenceFileId: reply }, data: { textCheck: textCheck as object } });
      await testDouble(reply);
      const { body: { data } } = await compare(invoice, reply);
      expect(data.outcome).toBe(outcome);
      expect(data.detail.reasons.map((reason: any) => reason.code)).toEqual(outcome === 'INCONCLUSIVE' ? ['PAGES_NOT_CERTAIN'] : []);
      // The sum is still shown, for the officer to look at both pages.
      expect(data.detail.arithmetic.difference.text).toContain('60,000');
    }
  });

  it('supports an invoice that its supplier confirms, recorded by an officer over the API', async () => {
    const [invoice, reply] = [await paper('invoice-kt-204'), await paper('supplier-reply-kt-204')];
    const how = 'Called the number in the tax register and spoke to the accountant';
    const said = await call(`/cases/${caseA}/evidence/${reply}/authority`, { state: 'AUTHENTICATED', how });
    expect(said).toMatchObject({ status: 201, body: { data: { state: 'AUTHENTICATED', method: 'officer-statement', recordedBy: 'Test officer' } } });
    expect((await compare(invoice, reply, { rounding: 'EXACT' })).body.data).toMatchObject({ outcome: 'SUPPORTED', detail: { arithmetic: { difference: { minor: '0' } } } });
    expect(audited.filter((event) => event.action === 'WRITE').every((event) => event.caseId === caseA && event.userId === officer)).toBe(true);
    expect(JSON.stringify(audited)).not.toMatch(/tax register|1,23,900|Kaveri/i);
    expect((await call(`/cases/${caseA}/evidence/${reply}/authority`, { state: 'AUTHENTICATED', how: 'ok' })).status).toBe(400);
  });

  describe('repeats and changes', () => {
    it('the same comparison gives the same record back, one after the other or at once', async () => {
      const [invoice, reply] = [await paper('invoice-r17'), await paper('supplier-reply-r17')];
      const together = await Promise.all([1, 2, 3, 4].map(() => compare(invoice, reply)));
      expect(new Set(together.map(({ body }) => body.data?.id)).size).toBe(1);
      const before = await counts();
      const again = await compare(invoice, reply);
      expect(again).toMatchObject({ status: 200, body: { data: { id: together[0]!.body.data.id } } });
      expect(await counts()).toEqual(before);
    });

    it('a withdrawn origin marks the old result, and the next comparison no longer contradicts', async () => {
      const [invoice, reply] = [await paper('invoice-r17'), await paper('supplier-reply-r17')];
      await testDouble(reply);
      const first = (await compare(invoice, reply)).body.data;
      await testDouble(reply, 'NOT_CONFIRMED');
      expect((await call(`/findings/${first.id}`)).body.data).toMatchObject({ outcome: 'CONTRADICTED', sourcesReplaced: true });
      expect((await compare(invoice, reply)).body.data).toMatchObject({ outcome: 'UNVERIFIED', detail: { reasons: [{ code: 'AUTHORITY_NOT_CONFIRMED' }] } });

      // What held before and holds again counts again, as a new record.
      await testDouble(reply);
      expect((await compare(invoice, reply)).body.data).toMatchObject({ outcome: 'CONTRADICTED', run: { version: 3, replaced: false } });
      expect((await call(`/findings/${first.id}`)).body.data.run.replaced).toBe(true);
    });

    it('a file that was read again is taken as it is now', async () => {
      const [invoice, reply] = [await paper('invoice-r17'), await paper('supplier-reply-r17')];
      await testDouble(reply);
      const first = (await compare(invoice, reply)).body.data;
      const second = await db.evidencePage.findUniqueOrThrow({ where: { evidenceFileId_page: { evidenceFileId: invoice, page: 2 } } });
      const words = (second.words as Array<{ text: string }>).map((word) => ({ ...word, text: word.text === '85,000.00' ? '25,000.00' : word.text }));
      await db.evidencePage.update({ where: { evidenceFileId_page: { evidenceFileId: invoice, page: 2 } }, data: { words } });
      expect((await compare(invoice, reply)).body.data).toMatchObject({ outcome: 'SUPPORTED', run: { version: 2 } });
      expect((await call(`/findings/${first.id}`)).body.data).toMatchObject({ outcome: 'CONTRADICTED', sourcesReplaced: true, run: { replaced: true } });
    });

    it('work that began before another comparison finished is refused', async () => {
      const [invoice, reply] = [await paper('invoice-r17'), await paper('supplier-reply-r17')];
      const topic = `invoice-total:${invoice}:${reply}`;
      const stale = await runNow(caseA, topic);
      await compare(invoice, reply);
      const late = recordOn(stale, { caseId: caseA, topic, method: 'exact-amounts', ruleVersion: '1', basis: 'older', evidenceVersionIds: [invoice, reply], startedAt: new Date() }, {});
      expect(await late.then(() => 'accepted', (error) => error.statusCode)).toBe(409);
    });
  });

  describe('access', () => {
    it('a file of another case is not found, whatever the path says, and no result is written', async () => {
      const [mine, theirs] = [await paper('invoice-r17'), await paper('supplier-reply-r17', { caseId: caseB })];
      const before = await counts();
      expect((await compare(mine, theirs)).status).toBe(404);
      expect((await compare(theirs, mine)).status).toBe(404);
      expect((await call(`/cases/${caseA}/evidence/${theirs}/authority`, { state: 'AUTHENTICATED', how: 'Called the supplier today' })).status).toBe(404);
      expect((await call(`/cases/${caseA}/financial-comparisons`, { check: 'STATEMENT_BALANCE', fileIds: [theirs] })).status).toBe(404);
      expect((await counts())[3]).toBe(before[3]);
      expect(await db.checkRun.count({ where: { caseId: caseB } })).toBe(0);
    });

    it('is for officers who may change the case', async () => {
      const [invoice, reply] = [await paper('invoice-r17'), await paper('supplier-reply-r17')];
      for (const id of [viewer, stranger]) {
        as(id);
        expect((await compare(invoice, reply)).status).toBe(403);
        expect((await call(`/cases/${caseA}/evidence/${reply}/authority`, { state: 'AUTHENTICATED', how: 'Called the supplier today' })).status).toBe(403);
      }
      as(viewer);
      expect((await call(`/cases/${caseA}/findings?method=exact-amounts`)).status).toBe(200);
    });

    it('a locked file, an unread one and one of another kind are refused, not judged', async () => {
      const invoice = await paper('invoice-r17');
      const before = await db.finding.count();
      const locked = await paper('supplier-reply-r17', { extra: { scanStatus: 'QUARANTINED', processingStatus: 'QUARANTINED' } });
      const unread = await paper('supplier-reply-r17', { extra: { pageCount: null } });
      const busy = await paper('supplier-reply-r17', { extra: { processingStatus: 'PROCESSING' } });
      const picture = await newFile(caseA, 'image/png', Buffer.from(`${tag} picture`));
      const statuses: number[] = [];
      for (const other of [locked, unread, busy, picture]) statuses.push((await compare(invoice, other)).status);
      expect(statuses).toEqual([409, 409, 409, 422]);
      expect((await compare(invoice, invoice)).status).toBe(400);
      expect(await db.finding.count()).toBe(before);
    });

    it('takes a protected person out of the answer', async () => {
      await db.person.create({ data: { id: `${tag}-person`, fullName: 'Kaveri Tools' } });
      await db.personCase.create({ data: { personId: `${tag}-person`, caseId: caseA, role: 'VICTIM', sensitivity: 'VICTIM_SEXUAL_OFFENCE' } });
      const { body } = await compare(await paper('invoice-kt-204'), await paper('supplier-reply-kt-204'));
      expect(JSON.stringify(body)).toContain('[Protected person 1]');
      expect(JSON.stringify(body)).not.toMatch(/kaveri/i);
      await db.personCase.deleteMany({ where: { personId: `${tag}-person` } });
    });
  });

  describe('statements', () => {
    const HEAD = ['Account No,TEST-0001', 'Currency,INR'];
    const first = [...HEAD, 'Statement period,01/11/2026 to 15/11/2026', 'Opening balance,"1,000.00"', 'Closing balance,400.00', 'Number of entries,3',
      'Date,Narration,Ref No,Debit,Credit,Balance', '02/11/2026,Rent,,200.00,,800.00', '05/11/2026,Tea,,200.00,,600.00', '05/11/2026,Tea,,200.00,,400.00'];
    const second = [...HEAD, 'Statement period,05/11/2026 to 30/11/2026', 'Opening balance,800.00', 'Closing balance,900.00', 'Number of entries,3',
      'Date,Narration,Ref No,Debit,Credit,Balance', '05/11/2026,Tea,,200.00,,600.00', '05/11/2026,Tea,,200.00,,400.00', '20/11/2026,Deposit,,,500.00,900.00'];
    const csv = (lines: string[]) => newFile(caseA, 'text/csv', Buffer.from([...lines, `Printed for,${tag} ${files}`].join('\n')));
    const balance = (...fileIds: string[]) => call(`/cases/${caseA}/financial-comparisons`, { check: 'STATEMENT_BALANCE', fileIds });

    it('add up over two overlapping files, name the rows counted once and point to the rows', async () => {
      const [a, b] = [await csv(first), await csv(second)];
      const { status, body: { data } } = await balance(b, a, a);
      expect(status).toBe(201);
      expect(data).toMatchObject({
        ruleId: 'FIN-STATEMENT-BALANCE', outcome: 'SUPPORTED',
        detail: { counted: 4, arithmetic: { operation: 'INR 1,000.00 + INR 500.00 - INR 600.00 = INR 900.00', stated: { text: 'INR 900.00' }, difference: { minor: '0' } } },
      });
      expect(data.detail.repeated).toEqual([
        { evidenceFileId: b, row: 8, sameAs: { evidenceFileId: a, row: 9 } }, { evidenceFileId: b, row: 9, sameAs: { evidenceFileId: a, row: 10 } },
      ]);
      const subject = data.sources.find((source: any) => source.role === 'SUBJECT').claim;
      expect(subject.observations.find((o: any) => o.kind === 'closing_balance')).toMatchObject({ evidenceFileId: b, locator: { kind: 'row', row: 5, evidenceFileId: b } });
      expect(data.sources.filter((source: any) => source.role === 'SUPPORTS')).toHaveLength(2);
      expect((await balance(a, b)).status).toBe(200);
    });

    it('that state another closing balance are contradicted by their own entries', async () => {
      const file = await csv(first.map((line) => line.replace('Closing balance,400.00', 'Closing balance,450.00')));
      expect((await balance(file)).body.data).toMatchObject({ outcome: 'CONTRADICTED', detail: { arithmetic: { difference: { text: 'INR 50.00' } } } });
    });

    it('that cannot be fetched are an error and no result, until a later run finishes', async () => {
      const file = await csv(first);
      storeIsDown = true;
      expect((await balance(file)).status).toBe(503);
      const failed = async () => (await call(`/cases/${caseA}/findings?method=exact-amounts`)).body.data.failedChecks.filter((check: any) => check.topic === `statement-balance:${file}`);
      expect(await failed()).toHaveLength(1);
      expect(await db.finding.count({ where: { run: { topic: `statement-balance:${file}` } } })).toBe(0);

      storeIsDown = false;
      store.set(file, Buffer.from('other bytes'));
      expect((await balance(file)).status).toBe(503);
      store.set(file, Buffer.from([...first, `Printed for,${tag} ${files - 1}`].join('\n')));
      expect((await balance(file)).body.data.outcome).toBe('SUPPORTED');
      expect(await failed()).toEqual([]);
    });
  });
}
