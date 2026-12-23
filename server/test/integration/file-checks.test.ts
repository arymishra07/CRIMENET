/** All checks of one file beside each other, on stored rows. Needs a Postgres with the migrations applied: set PGVECTOR_TEST_URL. */
import { describe, expect, it } from 'bun:test';
import { secretsIn, unzip } from '../helpers/archive.js';
import { reviewScenario } from './review.scenario.js';

const url = Bun.env.PGVECTOR_TEST_URL;

if (!url) {
  describe.skip('Checks of one file that do not agree (set PGVECTOR_TEST_URL)', () => {
    it('runs against a real Postgres', () => {});
  });
} else {
  const { db, audited, tag, officer, second, viewer, stranger, caseA, as, call, paper, compare, pair, correct, results, answer, checks, accept } = await reviewScenario(url, 'filechecks');
  const path = (file: string, ofCase = caseA) => `/cases/${ofCase}/evidence/${file}/checks`;
  const stateOf = (said: any, name: string) => said.checks.filter((check: any) => check.name === name).map((check: any) => check.state);
  const kinds = (said: any) => said.clashes.map((clash: any) => [clash.kind, clash.state]);
  const review = (finding: string, body: object) => call(`/findings/${finding}/reviews`, { decision: 'ACCEPTED', reason: 'I read both papers', expectedReviews: 0, ...body });

  /** An invoice that agrees with one paper, and an officer's correction, confirmed by another, that does not. */
  async function twoAnswers() {
    const made = await pair();
    const { body } = await correct(made.asRead, 'Rs. 1,24,900.00');
    as(second);
    expect((await answer(body.data.correction.id, 'CONFIRMED')).status).toBe(201);
    as(officer);
    return { ...made, corrected: (await results(made.invoice)).corrected };
  }

  it('is for those who may see the file, and only by the case it belongs to', async () => {
    const file = await paper('invoice-kt-204');
    const other = `${tag}-b`;
    const day = new Date('2026-01-01T00:00:00Z');
    await db.case.create({ data: { id: other, firNumber: other, firYear: 2026, policeStationId: `${tag}-station`, offenseType: 'CHEATING', narrative: 'x', occurredAt: day, registeredAt: day } });
    await db.caseAssignment.create({ data: { caseId: other, userId: officer, role: 'OWNER', grantedById: officer } });
    try {
      expect((await call(path(file))).status).toBe(200);
      as(viewer);
      expect((await call(path(file))).status).toBe(200);
      as(officer);
      for (const wrong of [path(file, other), path('no-such-file')]) expect(await call(wrong)).toMatchObject({ status: 404, body: { message: expect.any(String) } });
      as(stranger);
      expect((await call(path(file))).status).toBe(403);
      // Access to one file, and not to its case, gives nothing that was read out of the file.
      await db.accessGrant.create({ data: { userId: stranger, evidenceFileId: file, level: 'VIEW', expiresAt: new Date(Date.now() + 60_000) } });
      const refused = await call(path(file));
      expect([refused.status, refused.body.data]).toEqual([403, undefined]);
    } finally {
      await db.accessGrant.deleteMany({ where: { userId: stranger } });
      await db.caseAssignment.deleteMany({ where: { caseId: other } });
      await db.case.delete({ where: { id: other } });
    }
  });

  it('gives every check its own state, and what did not run is named above a good result', async () => {
    const { invoice, asRead } = await pair();
    audited.length = 0;
    const said = await checks(invoice);
    expect(said.clashes).toEqual([]);
    expect(stateOf(said, 'Amounts compared')).toEqual(['NO_PROBLEM_FOUND']);
    expect(said.checks.find((check: any) => check.findingId === asRead.id)).toMatchObject({
      says: 'The values agree.', of: expect.stringContaining('KT/204-26'), place: { part: 'AMOUNTS', evidenceFileId: invoice, page: 1, fileName: expect.stringContaining('paper-') }, rule: { id: asRead.ruleId, version: expect.any(String) }, at: expect.any(String),
    });
    expect(stateOf(said, 'Stored file and its fingerprint')).toEqual(['NOT_FINISHED']);
    expect(stateOf(said, 'Signatures in the PDF')).toEqual(['NOT_FINISHED']);
    expect(stateOf(said, 'Compared with an authorised reference')).toEqual(['NOT_POSSIBLE']);
    expect(said.headline.state).toBe('NOT_COMPLETE');
    expect(said.headline.notRun).toEqual(expect.arrayContaining(['Stored file and its fingerprint', 'Signatures in the PDF', 'Compared with an authorised reference']));
    // No sentence of a check repeats what stands in the file.
    expect(JSON.stringify(said.checks.map((check: any) => check.says))).not.toMatch(/1,23,900|123900|Kaveri/);
    // Nothing was written by looking.
    expect(audited.filter(({ action }) => action !== 'READ')).toEqual([]);
  });

  it("counts the server's own round over the stored files, and a change made without the application is a problem", async () => {
    const file = await paper('invoice-kt-204');
    const about = async () => { const said = await checks(file); return [...stateOf(said, 'Stored file and its fingerprint'), ...stateOf(said, 'Changes made without the application')]; };
    const [earlier, later] = [new Date(Date.now() - 60_000), new Date()];
    try {
      expect(await about()).toEqual(['NOT_FINISHED', 'NOT_FINISHED']);
      await db.storedFileCheck.create({ data: { evidenceFileId: file, result: 'MATCH', checkedAt: earlier } });
      expect(await about()).toEqual(['NO_PROBLEM_FOUND', 'NO_PROBLEM_FOUND']);
      // A round that could not read the file says nothing, also after a good one.
      await db.storedFileCheck.update({ where: { evidenceFileId: file }, data: { result: 'ERROR', checkedAt: later } });
      expect(await about()).toEqual(['FAILED', 'FAILED']);
      await db.storedFileCheck.update({ where: { evidenceFileId: file }, data: { result: 'MATCH' } });
      const { id } = await db.outsideChange.create({ data: { subject: `file:${file}`, kind: 'FILE', evidenceFileId: file, caseId: caseA, windowTo: later, found: {} } });
      expect(await about()).toEqual(['NO_PROBLEM_FOUND', 'PROBLEM']);
      expect((await checks(file)).headline).toMatchObject({ state: 'PROBLEM', text: expect.stringContaining('Changes made without the application') });
      await db.outsideChange.update({ where: { id }, data: { state: 'CLOSED', closedAt: new Date(), adminId: second, adminAt: new Date(), adminNote: 'Looked', officerId: officer, officerAt: new Date(), officerNote: 'Looked' } });
      expect(await about()).toEqual(['NO_PROBLEM_FOUND', 'NO_PROBLEM_FOUND']);
    } finally {
      // The record of the change stays, closed: the database lets nobody delete it.
      await db.storedFileCheck.deleteMany({ where: { evidenceFileId: file } });
    }
  });

  it('a check that is running or broke off is never fine', async () => {
    const file = await paper('invoice-kt-204');
    const at = new Date();
    const log = await db.evidenceStageLog.create({ data: { evidenceFileId: file, stage: 'PDF_SIGNATURES', status: 'RUNNING', startedAt: at } });
    expect(stateOf(await checks(file), 'Signatures in the PDF')).toEqual(['NOT_FINISHED']);
    await db.evidenceStageLog.update({ where: { id: log.id }, data: { status: 'ERROR', error: 'broke off', finishedAt: at } });
    expect(stateOf(await checks(file), 'Signatures in the PDF')).toEqual(['FAILED']);

    const one = { field: 'Signature1', kind: 'SIGNATURE', problem: null, coverage: { state: 'WHOLE_REVISION', signedBytes: 10, bytesAfter: 5, laterUpdates: 1 }, bytes: 'INTACT', trust: { state: 'TRUSTED', anchor: 'Test CA' }, revocation: { state: 'NOT_REVOKED', revokedAt: null }, changes: { state: 'NOT_PERMITTED', kind: null }, time: null, signer: null };
    await db.evidenceStageLog.update({ where: { id: log.id }, data: { status: 'COMPLETED', error: null, metrics: { tool: 'test', toolVersion: '1', sha256: 'x', trustData: { certificates: 1, revocationLists: 0, sha256: null }, looseSignatureData: false, signatures: [one] } } });
    const signed = await checks(file);
    expect(kinds(signed)).toEqual([['AS_SIGNED', 'OPEN']]);
    expect(signed.headline).toMatchObject({ state: 'PROBLEM', clashes: 1 });
    await db.evidenceStageLog.deleteMany({ where: { evidenceFileId: file } });
  });

  it('two results on one value: nobody accepts one of them without having both in view, and the first stays as it was', async () => {
    const { invoice, reply, asRead, corrected } = await twoAnswers();
    const untouched = await db.finding.findUniqueOrThrow({ where: { id: asRead.id }, include: { sources: true } });
    const said = await checks(invoice);
    expect(said.headline).toMatchObject({ state: 'PROBLEM', clashes: 1 });
    const clash = said.clashes.find((one: any) => one.kind === 'VALUE_AGREES');
    expect(clash).toMatchObject({ state: 'OPEN', question: 'Does this value agree with the other papers?', results: expect.arrayContaining([asRead.id, corrected.id]), answer: null });
    expect(clash.sides.map((side: any) => side.text).sort()).toEqual(['The values agree.', 'With the correction of an officer, the values do not agree.']);
    // The other file of the comparison shows the same point.
    expect((await checks(reply)).clashes.map(({ key }: any) => key)).toContain(clash.key);

    audited.length = 0;
    const silent = await review(asRead.id, {});
    expect([silent.status, silent.body.message]).toEqual([409, expect.stringContaining('Does this value agree with the other papers?')]);
    expect((await review(asRead.id, { clashesSeen: ['VALUE_AGREES:made-up'] })).status).toBe(409);
    expect(await db.reviewEvent.count({ where: { findingId: asRead.id } })).toBe(0);
    expect(audited.filter(({ metadata }) => metadata?.change === 'review')).toEqual([]);
    // Any other decision needs no clash in view: it sets nothing in force that another check denies.
    expect((await accept(invoice, asRead.id, 'The correction names the wrong line')).status).toBe(201);

    const after = await checks(invoice);
    expect(after.clashes.find((one: any) => one.key === clash.key)).toMatchObject({ state: 'ANSWERED', answer: { by: 'Test officer', reason: 'The correction names the wrong line' } });
    expect(after.headline.clashes).toBe(0);
    // Both results are still there, each with its own answer.
    expect(stateOf(after, 'Amounts compared').sort()).toEqual(['NO_PROBLEM_FOUND', 'PROBLEM']);
    expect(after.headline.state).toBe('PROBLEM');
    expect(await db.finding.findUniqueOrThrow({ where: { id: asRead.id }, include: { sources: true } })).toEqual(untouched);
    const [decision] = (await results(invoice)).asRead.reviews;
    expect(decision.clashesSeen).toContainEqual({ key: clash.key, question: clash.question });
    const entry = audited.find(({ metadata }) => metadata?.change === 'review')!;
    expect(entry.metadata.clashesSeen).toContain(clash.key);
    expect(JSON.stringify(audited)).not.toMatch(/1,24,900|124900|wrong line/);
  });

  it('a result that was set aside is no longer listed, and accepting it again shows the clash it would bring back', async () => {
    const { invoice, asRead, corrected } = await twoAnswers();
    expect((await review(corrected.id, { decision: 'DISMISSED', reason: 'The correction was a mistake' })).status).toBe(201);
    // Until another officer confirms that, the result counts.
    expect(kinds(await checks(invoice)).map(([kind]: string[]) => kind)).toContain('VALUE_AGREES');
    const { reviews: [waits] } = (await results(invoice)).corrected;
    as(second);
    expect((await call(`/reviews/${waits.id}/second-review`, { answer: 'CONFIRMED', reason: 'I see it too' })).status).toBe(201);
    as(officer);
    const said = await checks(invoice);
    expect(said.clashes).toEqual([]);
    expect(stateOf(said, 'Amounts compared')).toEqual(['NO_PROBLEM_FOUND']);
    expect((await review(asRead.id, {})).status).toBe(201);

    expect(kinds(await checks(invoice)).length).toBe(0);
    expect((await checks(invoice, corrected.id)).clashes.map(({ kind }: any) => kind)).toContain('VALUE_AGREES');
    const again = await review(corrected.id, { expectedReviews: 1 });
    expect([again.status, again.body.message]).toEqual([409, expect.stringContaining('Another check says something else')]);
    // It rests on this officer's own correction. That another check denies it is for somebody else to judge.
    audited.length = 0;
    const own = await accept(invoice, corrected.id, 'Read again, it does say 1,24,900', 1);
    expect([own.status, own.body.message]).toEqual([403, expect.stringContaining('what you stated yourself')]);
    expect(await db.reviewEvent.count({ where: { findingId: corrected.id } })).toBe(1);
    expect(audited.filter(({ metadata }) => metadata?.change === 'review')).toEqual([]);
    as(second);
    expect((await accept(invoice, corrected.id, 'Read again, it does say 1,24,900', 1)).status).toBe(201);
  });

  it('two copies with two totals', async () => {
    // The second one is a copy in which the total was changed, in its text and in its picture.
    const [first, copy] = [await paper('invoice-kt-204'), await paper('invoice-kt-204', { text: { '1,23,900.00': '1,28,900.00' } })];
    const page = await db.evidencePage.findFirstOrThrow({ where: { evidenceFileId: copy } });
    await db.evidencePage.updateMany({ where: { evidenceFileId: copy }, data: { textCheck: { ...(page.textCheck as object), values: [] } } });
    const reply = await paper('supplier-reply-kt-204');
    expect((await call(`/cases/${caseA}/evidence/${reply}/authority`, { state: 'AUTHENTICATED', how: 'Called the number in the register' })).status).toBe(201);
    const [agrees, differs] = [await compare(first, reply), await compare(copy, reply)];
    expect([agrees.outcome, differs.outcome]).toEqual(['SUPPORTED', 'CONTRADICTED']);

    const run = crypto.randomUUID();
    const at = new Date();
    await db.checkRun.create({ data: { id: run, caseId: caseA, topic: run, version: 1, inputKey: run, method: 'x', methodVersion: '1', status: 'COMPLETED', startedAt: at, finishedAt: at } });
    await db.sourceRelationship.create({ data: { id: run, caseId: caseA, runId: run, fromVersionId: copy, toVersionId: first, kind: 'DUPLICATE_OF' } });
    try {
      const said = await checks(first);
      expect(kinds(said)).toEqual([['TOTAL_OF_PAPER', 'OPEN']]);
      expect(said.headline.state).toBe('CLASH');
      expect(said.clashes[0].sides.map((side: any) => [side.place.evidenceFileId, side.read]).sort()).toEqual([[first, 'Rs. 1,23,900.00'], [copy, 'Rs. 1,28,900.00']].sort());
      expect((await review(agrees.id, {})).status).toBe(409);
      // Nothing else of the other paper is said about this one.
      expect(stateOf(said, 'Amounts compared')).toEqual(['NO_PROBLEM_FOUND']);
      expect((await checks(copy)).headline).toMatchObject({ state: 'PROBLEM', clashes: 1 });
    } finally {
      await db.$executeRawUnsafe(`ALTER TABLE "source_relationship" DISABLE TRIGGER USER`);
      await db.sourceRelationship.delete({ where: { id: run } });
      await db.$executeRawUnsafe(`ALTER TABLE "source_relationship" ENABLE TRIGGER USER`);
    }
  });

  it('a file that is locked later: the result that rests on it is an open point, and nothing read in it is shown', async () => {
    const { invoice, reply, asRead } = await pair();
    await db.evidenceFile.update({ where: { id: reply }, data: { processingStatus: 'QUARANTINED' } });
    const said = await checks(invoice);
    expect(kinds(said)).toEqual([['MAY_BE_USED', 'OPEN']]);
    expect(said.headline.state).toBe('CLASH');
    expect((await review(asRead.id, {})).status).toBe(409);

    const locked = await checks(reply);
    expect(locked.headline).toMatchObject({ state: 'LOCKED', clashes: 1 });
    expect(stateOf(locked, 'Virus scan')).toEqual(['PROBLEM']);
    expect(JSON.stringify(locked)).not.toMatch(/1,23,900|123,900|123900|KT\/204/);
  });

  it('an FIR that a result used as proof', async () => {
    const { invoice, reply, asRead } = await pair();
    await db.evidenceFile.update({ where: { id: reply }, data: { sourceType: 'FIR', firStanding: 'NOT_FORM' } });
    const said = await checks(invoice);
    expect(kinds(said)).toEqual([['MAY_BE_USED', 'OPEN']]);
    expect(said.checks.find((check: any) => check.findingId === asRead.id)).toMatchObject({ state: 'NEEDS_OFFICER' });
    // The FIR itself: an officer said so, and its printed form was not found.
    const fir = await checks(reply);
    expect(kinds(fir).map(([kind]: string[]) => kind).sort()).toEqual(['IS_FIR', 'MAY_BE_USED']);
    expect(stateOf(fir, 'Amounts compared').includes('NO_PROBLEM_FOUND')).toBe(false);
  });

  it('the ledger and the stored file, and a time after the stated collection that an officer explains', async () => {
    const file = await paper('invoice-kt-204');
    await db.auditLog.create({ data: { actorType: 'SYSTEM', action: 'EVIDENCE_VERIFY', outcome: 'SUCCESS', requestId: tag, resourceType: 'evidence', resourceId: file, caseId: caseA, metadata: { stored: 'MATCH', ledger: 'MISMATCH' } } });
    // An older entry of another kind, and one that did not finish, are not the outcome of a comparison.
    await db.auditLog.create({ data: { actorType: 'SYSTEM', action: 'EVIDENCE_VERIFY', outcome: 'ERROR', requestId: tag, resourceType: 'evidence', resourceId: file, caseId: caseA, metadata: { stored: 'MISMATCH' } } });
    const said = await checks(file);
    expect(kinds(said)).toEqual([['AS_RECEIVED', 'OPEN']]);
    expect([stateOf(said, 'Stored file and its fingerprint'), stateOf(said, 'Fingerprint in the ledger')]).toEqual([['NO_PROBLEM_FOUND'], ['PROBLEM']]);
    expect(said.headline.state).toBe('PROBLEM');

    const own = { caseId: caseA, evidenceFileId: file };
    await db.fileTimeReading.create({ data: { ...own, readerVersion: 'test', outcome: 'FOUND', times: [{ kind: 'CHANGED', field: 'ModDate', written: '20261210', local: '2026-12-10T12:00:00', offset: '+05:30' }] } });
    await db.collectionStatement.create({ data: { ...own, collectedAt: new Date('2026-12-08T06:30:00Z'), enteredAs: '2026-12-08T12:00:00+05:30', statedById: officer } });
    const timed = await checks(file);
    expect(timed.clashes.find((clash: any) => clash.kind === 'WHEN_MADE')).toMatchObject({ state: 'OPEN', sides: [{ check: 'Times inside the file' }, { check: 'What an officer stated' }] });
    expect(stateOf(timed, 'Time before the upload')).toEqual(['NEEDS_OFFICER']);
    await db.timeExplanation.create({ data: { ...own, codes: ['AFTER_COLLECTION', 'NO_TIME', 'LONG_GAP', 'FUTURE', 'BEFORE_OFFENCE'], explanation: 'Saved again at the station', explainedById: officer } });
    const explained = await checks(file);
    expect(explained.clashes.find((clash: any) => clash.kind === 'WHEN_MADE')).toMatchObject({ state: 'ANSWERED', answer: { by: 'Test officer', reason: 'Saved again at the station' } });
    for (const table of ['time_explanation', 'collection_statement', 'file_time_reading']) {
      await db.$executeRawUnsafe(`ALTER TABLE "${table}" DISABLE TRIGGER USER`);
      await db.$executeRawUnsafe(`DELETE FROM "${table}" WHERE "evidenceFileId" = $1`, file);
      await db.$executeRawUnsafe(`ALTER TABLE "${table}" ENABLE TRIGGER USER`);
    }
  });

  it('goes into the exported package: both answers, the decision with the clash in view, and no value beyond the results themselves', async () => {
    const { invoice, reply, asRead } = await twoAnswers();
    expect((await accept(invoice, asRead.id, 'The correction names the wrong line')).status).toBe(201);
    const packageOf = async (evidenceIds: string[]) => {
      as(officer, 'SUPERVISOR');
      const asked = await call(`/cases/${caseA}/export`, { filters: { evidenceIds } });
      expect(asked.status).toBe(201);
      return unzip((await call(`/cases/${caseA}/export/${asked.body.data.id}/download`)).bytes);
    };
    const [first, again] = [await packageOf([invoice, reply]), await packageOf([invoice, reply])];
    expect(first.get('comparisons.json')!.equals(again.get('comparisons.json')!)).toBe(true);
    const packaged = JSON.parse(first.get('comparisons.json')!.toString());
    expect(packaged.checks.files.map(({ headline }: any) => headline)).toEqual(['A check found a problem: Amounts compared.', 'A check found a problem: Amounts compared.']);
    const [{ clashes, checks: listed, notRun }] = packaged.checks.files;
    expect(clashes).toEqual([expect.objectContaining({ question: 'Does this value agree with the other papers?', state: 'ANSWERED', answer: expect.objectContaining({ by: 'Test officer', reason: 'The correction names the wrong line' }) })]);
    expect(notRun).toContain('Signatures in the PDF');
    expect(listed.filter(({ findingId }: any) => findingId).map(({ state }: any) => state).sort()).toEqual(['NO_PROBLEM_FOUND', 'PROBLEM']);
    expect(JSON.stringify(packaged.checks)).not.toMatch(/1,23,900|1,24,900|123900|124900|Kaveri/);
    expect(packaged.findings.find(({ id }: any) => id === asRead.id).decisions[0].inView).toEqual(['Does this value agree with the other papers?']);
    // With one of the two files only, the point is still there.
    const alone = JSON.parse((await packageOf([invoice])).get('comparisons.json')!.toString());
    expect(alone.checks.files[0].clashes[0].sides.map(({ file }: any) => file)).toContain('[A file that is not in this package]');
  });

  it('keeps the name of a protected person out of every part of the answer', async () => {
    const { invoice } = await twoAnswers();
    await db.evidenceFile.update({ where: { id: invoice }, data: { originalFileName: 'Kaveri Tools bill.pdf' } });
    await db.person.create({ data: { id: `${tag}-person`, fullName: 'Kaveri Tools' } });
    await db.personCase.create({ data: { personId: `${tag}-person`, caseId: caseA, role: 'VICTIM', sensitivity: 'VICTIM_SEXUAL_OFFENCE' } });
    try {
      const said = JSON.stringify(await checks(invoice));
      expect(said).toContain('[Protected person 1] bill.pdf');
      expect(said).not.toContain('Kaveri');
      as(officer, 'SUPERVISOR');
      const asked = await call(`/cases/${caseA}/export`, { filters: { evidenceIds: [invoice] } });
      expect(await secretsIn((await call(`/cases/${caseA}/export/${asked.body.data.id}/download`)).bytes, ['Kaveri'])).toEqual([]);
    } finally {
      await db.personCase.deleteMany({ where: { personId: `${tag}-person` } });
    }
  });
}
