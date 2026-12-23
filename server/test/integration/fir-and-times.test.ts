/** Needs a Postgres with the migrations applied: set PGVECTOR_TEST_URL. The database keeps these records, so use a throwaway one. */
import { afterAll, beforeAll, describe, expect, it, mock } from 'bun:test';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../src/generated/prisma/client.js';

const url = Bun.env.PGVECTOR_TEST_URL;

if (!url) {
  describe.skip('The FIR of a case and the time before upload (set PGVECTOR_TEST_URL)', () => {
    it('runs against a real Postgres', () => {});
  });
} else {
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
  mock.module('../../src/lib/db.js', () => ({ default: db }));
  const record = async () => {};
  mock.module('../../src/audit/audit.service.js', () => ({ audit: { record, recordRead: record }, logAuditAction: record }));
  const { attachToCase } = await import('../../src/evidence/fir-attach.js');
  const { chooseFir, firOfCase, settleFirstFir } = await import('../../src/evidence/fir-of-case.js');
  const { explainTimes, stateCollection, timesOf } = await import('../../src/evidence/times/times.service.js');

  const tag = `fir-${Date.now()}`;
  const id = (name: string) => `${tag}-${name}`;
  const at = new Date('2026-12-05T10:00:00Z');
  /** What the database said. (Bun's `expect().rejects` can wait for ever on these.) */
  const said = async (work: Promise<unknown>) => work.then(() => 'accepted', (error) => `${error} ${JSON.stringify(error)}`);
  const status = async (work: Promise<unknown>) => work.then(() => 'done', (error: { statusCode?: number }) => error.statusCode ?? String(error));

  const caseRow = (name: string) => ({
    id: id(name), firNumber: id(name), firYear: 2026, policeStationId: id('station'), offenseType: 'x', narrative: 'x', occurredAt: at, registeredAt: at,
  });
  const intake = (name: string, over: object = {}) => db.firIntake.create({ data: {
    id: id(name), uploadedById: id('asha'), originalFileName: `${name}.pdf`, declaredMimeType: 'application/pdf', detectedMimeType: 'application/pdf', sizeBytes: 5n,
    sha256Hash: id(name), sha512Hash: id(name), storageKey: `intake/${id(name)}/original.pdf`, scanStatus: 'CLEAN', uploadedAt: at,
    expiresAt: new Date(Date.now() + 3_600_000), reading: { fir: { fields: [] } }, readAt: at, ...over,
  } });
  const file = (name: string, caseId: string, over: object = {}) => db.evidenceFile.create({ data: {
    id: id(name), caseId, originalFileName: `${name}.pdf`, declaredMimeType: 'application/pdf', detectedMimeType: 'application/pdf', sizeBytes: 1,
    sha256Hash: id(name), sha512Hash: id(name), storageKey: id(name), scanStatus: 'CLEAN', uploadedById: id('asha'), sourceType: 'FIR', uploadedAt: at, ...over,
  } });
  const register = (name: string, intakeName: string, officer = 'asha') => db.$transaction(async (tx) => {
    await tx.case.create({ data: caseRow(name) });
    return attachToCase(tx, id(officer), id(intakeName), id(name));
  });

  beforeAll(async () => {
    await db.policeStation.create({ data: { id: id('station'), name: tag, code: tag, district: 'd', state: 's' } });
    await db.user.createMany({ data: ['asha', 'ravi'].map((name) => ({ id: id(name), name, email: `${id(name)}@example.org` })) });
    await db.case.createMany({ data: ['a', 'b', 'c'].map(caseRow) });
  });
  afterAll(() => db.$disconnect());

  describe('an FIR given before its case', () => {
    it('becomes the FIR of the case of its officer, with everything it was received with, and is used once', async () => {
      await intake('one');
      await register('with-fir', 'one');
      const stored = await db.evidenceFile.findUniqueOrThrow({ where: { id: id('one') }, include: { version: true } });
      expect(stored).toMatchObject({ caseId: id('with-fir'), sourceType: 'FIR', sha256Hash: id('one'), storageKey: `intake/${id('one')}/original.pdf`, uploadedAt: at, version: { version: 1, sha256: id('one') } });
      expect(await db.firIntake.findUnique({ where: { id: id('one') } })).toMatchObject({ state: 'ATTACHED', caseId: id('with-fir'), reading: null });
      expect((await firOfCase(id('with-fir'))).current).toMatchObject({ id: id('one'), beforeCase: true, uploadedBy: 'asha' });

      expect(await status(register('again', 'one'))).toBe(409);
      expect(await db.case.findUnique({ where: { id: id('again') } })).toBeNull();
    });

    it('is refused for another officer and after its time, and then there is no case either', async () => {
      await intake('two');
      await intake('late', { expiresAt: new Date(Date.now() - 1000) });
      expect(await status(register('other', 'two', 'ravi'))).toBe(409);
      expect(await status(register('other', 'late'))).toBe(409);
      expect(await db.case.findUnique({ where: { id: id('other') } })).toBeNull();
      expect(await db.firIntake.findUnique({ where: { id: id('two') } })).toMatchObject({ state: 'OPEN' });
    });

    it('is a receipt that cannot be deleted, reopened, changed or left half done', async () => {
      const where = { id: id('one') };
      const open = { id: id('two') };
      expect(await said(db.firIntake.delete({ where: open }))).toContain('fir_intake_is_a_receipt');
      expect(await said(db.firIntake.update({ where, data: { state: 'OPEN', endedAt: null, caseId: null } }))).toContain('fir_intake_is_a_receipt');
      expect(await said(db.firIntake.update({ where, data: { caseId: id('a') } }))).toContain('fir_intake_is_a_receipt');
      for (const data of [{ sha256Hash: 'x' }, { uploadedAt: new Date() }, { uploadedById: id('ravi') }, { storageKey: 'x' }]) {
        expect(await said(db.firIntake.update({ where: open, data }))).toContain('fir_intake_is_a_receipt');
      }
      expect(await said(db.firIntake.update({ where, data: { bytesRemovedAt: new Date() } }))).toContain('fir_intake_removed_only_unused');
      expect(await said(db.firIntake.update({ where: open, data: { state: 'ATTACHED', endedAt: new Date() } }))).toContain('fir_intake_');
      expect(await said(db.firIntake.update({ where: open, data: { state: 'DISCARDED', endedAt: new Date() } }))).toContain('fir_intake_reading_only_open');
    });
  });

  describe('the FIR of a case', () => {
    it('is none until there is one, and the first stays when a second comes', async () => {
      expect(await firOfCase(id('a'))).toEqual({ current: null, others: [], asked: [], choices: [] });
      await file('older', id('a'));
      // From before choices were kept: the first is the FIR of the case all the same.
      expect((await firOfCase(id('a'))).current!.id).toBe(id('older'));
      await file('newer', id('a'), { uploadedAt: new Date(at.getTime() + 1000) });
      await db.$transaction((tx) => settleFirstFir(tx, id('a')));
      await db.$transaction((tx) => settleFirstFir(tx, id('a')));
      const now = await firOfCase(id('a'));
      expect([now.current!.id, now.others.map((other) => other.id), now.choices]).toEqual([id('older'), [id('newer')], [expect.objectContaining({ number: 1, reason: null, by: null })]]);
    });

    it('changes only by an officer\'s choice with a reason, and the earlier choice stays', async () => {
      await file('list', id('a'), { sourceType: 'CDR' });
      await file('elsewhere', id('b'));
      expect(await status(chooseFir(id('a'), id('list'), 'by mistake', id('asha')))).toBe(400);
      expect(await status(chooseFir(id('a'), id('elsewhere'), 'by mistake', id('asha')))).toBe(404);
      expect(await status(chooseFir(id('a'), id('older'), 'same again', id('asha')))).toBe(409);
      const now = await chooseFir(id('a'), id('newer'), 'The first is an unsigned draft', id('asha'));
      expect([now.current!.id, now.others.map((other) => other.id), now.choices.map((choice) => [choice.number, choice.evidenceFileId, choice.by])])
        .toEqual([id('newer'), [id('older')], [[2, id('newer'), 'asha'], [1, id('older'), null]]]);
    });

    it('is kept by the database: no second choice without a reason, no file of another case, no change', async () => {
      const row = { caseId: id('a'), number: 3, evidenceFileId: id('older'), chosenById: id('asha'), reason: 'r' };
      expect(await said(db.caseFirChoice.create({ data: { ...row, reason: ' ' } }))).toContain('case_fir_choice_explained');
      expect(await said(db.caseFirChoice.create({ data: { ...row, evidenceFileId: id('elsewhere') } }))).toMatch(/P2003|foreign key/i);
      expect(await said(db.caseFirChoice.updateMany({ where: { caseId: id('a') }, data: { reason: 'x' } }))).toContain('before_upload_records_stay');
    });
  });

  describe('the time before upload', () => {
    const reading = (over: object = {}) => ({ caseId: id('c'), evidenceFileId: id('photo'), readerVersion: 'test', outcome: 'NONE' as const, times: [], ...over });

    it('stays marked until an officer explains it, and what comes later is open again', async () => {
      await file('photo', id('c'), { sourceType: null, detectedMimeType: 'image/jpeg' });
      expect((await timesOf(id('photo'))).mark).toEqual({ state: 'NOT_KNOWN', open: [] });
      expect(await status(explainTimes(id('photo'), id('asha'), 'nothing is open'))).toBe(409);
      await db.fileTimeReading.create({ data: reading() });
      expect((await timesOf(id('photo'))).mark.open.map(({ code }) => code)).toEqual(['NO_TIME']);
      const explained = await explainTimes(id('photo'), id('asha'), 'WhatsApp takes the time out of pictures');
      expect(explained).toMatchObject({ mark: { state: 'EXPLAINED', open: [] }, explanations: [{ codes: ['NO_TIME'], by: { name: 'asha' } }] });
      const later = await stateCollection(id('photo'), id('ravi'), { collectedAt: '2026-11-01T10:00:00+05:30', source: 'phone of the informant' });
      expect(later.mark.open.map(({ code }) => code)).toEqual(['NO_TIME', 'LONG_GAP']);
      expect(later.collections).toMatchObject([{ enteredAs: '2026-11-01T10:00:00+05:30', collectedAt: '2026-11-01T04:30:00.000Z', collectedBy: null, by: { name: 'ravi' } }]);
      expect(await db.evidenceFile.findUnique({ where: { id: id('photo') } })).toMatchObject({ scanStatus: 'CLEAN', processingStatus: 'UPLOADED' });
    });

    it('does not show the name of a protected person that an officer wrote', async () => {
      await db.person.create({ data: { id: id('victim'), fullName: 'Sunita Deshmukh', caseLinks: { create: { caseId: id('c'), role: 'VICTIM', sensitivity: 'VICTIM_SEXUAL_OFFENCE' } } } });
      const answer = JSON.stringify(await stateCollection(id('photo'), id('asha'), { source: 'phone of Sunita Deshmukh' }));
      expect(answer).toContain('phone of [Protected person 1]');
      expect(answer).not.toContain('Deshmukh');
      expect((await db.collectionStatement.findFirstOrThrow({ where: { evidenceFileId: id('photo') }, orderBy: { createdAt: 'desc' } })).source).toBe('phone of Sunita Deshmukh');
    });

    it('has records that say something, belong to the case of the file, and are only added', async () => {
      const own = { caseId: id('c'), evidenceFileId: id('photo') };
      expect(await said(db.fileTimeReading.create({ data: reading({ outcome: 'ERROR' }) }))).toContain('file_time_reading_error_said');
      expect(await said(db.fileTimeReading.create({ data: reading({ error: 'x' }) }))).toContain('file_time_reading_error_said');
      expect(await said(db.fileTimeReading.create({ data: reading({ caseId: id('b') }) }))).toMatch(/P2003|foreign key/i);
      expect(await said(db.collectionStatement.create({ data: { ...own, statedById: id('asha'), source: ' ' } }))).toContain('collection_statement_says_something');
      expect(await said(db.collectionStatement.create({ data: { ...own, statedById: id('asha'), collectedAt: at } }))).toContain('collection_statement_as_given');
      expect(await said(db.timeExplanation.create({ data: { ...own, explainedById: id('asha'), explanation: 'x', codes: [] } }))).toContain('time_explanation_explained');
      for (const table of [db.fileTimeReading, db.collectionStatement, db.timeExplanation] as any[]) {
        expect(await said(table.updateMany({ where: own, data: { createdAt: at } }))).toContain('before_upload_records_stay');
        expect(await said(table.deleteMany({ where: own }))).toContain('before_upload_records_stay');
      }
    });
  });
}
