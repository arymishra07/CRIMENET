/** Needs a Postgres with the migrations applied: set PGVECTOR_TEST_URL. Its own rows are removed at the end. */
import { describe, expect, it } from 'bun:test';
import { unzip } from '../helpers/archive.js';
import { reviewScenario } from './review.scenario.js';

const url = Bun.env.PGVECTOR_TEST_URL;

if (!url) {
  describe.skip('An officer contests a result (set PGVECTOR_TEST_URL)', () => {
    it('runs against a real Postgres', () => {});
  });
} else {
  const { db, audited, store, tag, officer, second, viewer, caseA, as, call, paper, compare, pair, invoiceClaim, totalPlace, results, waiting, refusedBy } = await reviewScenario(url, 'contest');

  const contest = (finding: any, says: string, basis: object, extra: object = {}) =>
    call(`/findings/${finding.id}/contests`, { says, reason: 'I looked at the papers', basis, expectedContests: 0, ...extra });
  const wrongValue = (finding: any, value: string) => ({ kind: 'VALUE_READ_WRONG', claimId: invoiceClaim(finding).id, field: 'total', value, place: totalPlace(finding), expected: null });
  const answer = (id: string, given: string) => call(`/contests/${id}/second-review`, { answer: given, reason: 'I looked at both' });
  const seen = async (id: string) => (await call(`/findings/${id}`)).body.data;
  const calculation = (text: string) => ({ kind: 'CALCULATION', calculation: text });
  const step = (one: any, what: RegExp) => one.recheck.steps.find((each: any) => what.test(each.what));

  it('the check says 2+2=4 and the officer says 2+2=5: the result stands, with the working, and a second officer looks', async () => {
    const { asRead } = await pair();
    const { status, body } = await contest(asRead, 'CONTRADICTED', calculation('2 + 2 = 5'));
    expect(status).toBe(201);
    const made = body.data.contest;
    expect(made).toMatchObject({
      findingId: asRead.id, outcome: 'SUPPORTED', says: 'CONTRADICTED', by: { id: officer }, state: 'DIFFER', secondOfficer: 'WAITING', error: null,
      recheck: { answer: 'RESULT_STANDS', outcome: 'SUPPORTED', because: expect.stringContaining('2 + 2 = 4, not 5'), nextStep: expect.stringContaining('second officer') },
    });
    expect(step(made, /calculation of the officer/)).toMatchObject({ holds: false, found: expect.stringContaining('2 + 2 = 4, not 5') });
    expect(step(made, /calculation of the rule/)).toMatchObject({ holds: true, found: 'INR 1,23,900.00 - INR 1,23,900.00 = INR 0.00' });
    expect(step(made, /original files/)).toMatchObject({ holds: true, places: [expect.anything(), expect.anything()] });
    expect(JSON.stringify(made)).not.toMatch(/score|%|fraud|guilt|motive|mistake/i);

    // The first result is as it was, and the answer is not listed as a result of its own.
    const now = await seen(asRead.id);
    expect(now).toMatchObject({ outcome: 'SUPPORTED', run: asRead.run, contests: [{ id: made.id }], nextStep: expect.stringContaining('second officer') });
    expect((await call(`/cases/${caseA}/findings`)).body.data.findings.some((one: any) => one.run.method === 'contest-recheck')).toBe(false);

    // Not the same person, in the API and in the database.
    expect((await waiting()).find((one) => one.id === made.id)).toMatchObject({ kind: 'CONTEST', mayAnswer: false });
    expect((await answer(made.id, 'CONFIRMED')).status).toBe(403);
    const { runId } = await db.claim.findUniqueOrThrow({ where: { id: made.id } });
    expect(await refusedBy(db.secondReview.create({ data: { caseId: caseA, officerRunId: runId, authorId: officer, officerId: officer, answer: 'CONFIRMED', reason: 'x' } }))).toBe('second_review_by_somebody_else');
    as(viewer);
    expect((await answer(made.id, 'CONFIRMED')).status).toBe(403);
    expect((await contest(asRead, 'CONTRADICTED', calculation('2 + 2 = 6'))).status).toBe(403);
    as(second);
    expect((await answer(made.id, 'REFUSED')).status).toBe(201);
    expect((await answer(made.id, 'CONFIRMED')).status).toBe(409);
    expect((await seen(asRead.id)).contests).toMatchObject([{ secondOfficer: 'REFUSED', answer: { by: { id: second }, reason: 'I looked at both' } }]);
    expect(JSON.stringify(audited)).not.toMatch(/I looked at|2 \+ 2/);
  });

  it('a value that was misread: the check agrees with the officer, and nobody else is needed', async () => {
    const { invoice, asRead } = await pair({ text: { '1,23,900.00': '1,28,900.00' } });
    expect(asRead.outcome).toBe('INCONCLUSIVE');
    const { body } = await contest(asRead, 'SUPPORTED', wrongValue(asRead, '1,23,900.00'));
    expect(body.data.contest).toMatchObject({ state: 'AGREED', secondOfficer: 'NOT_NEEDED', recheck: { answer: 'AGREES_WITH_OFFICER', outcome: 'SUPPORTED', missing: [] }, basis: { evidenceFileId: invoice, locator: { page: 1 } } });
    expect(step(body.data.contest, /^Sum/)).toMatchObject({ holds: true, places: [{ evidenceFileId: invoice }] });
    // It is the same correction as one made on its own, so its result stands beside the first one.
    expect((await results(invoice)).corrected).toMatchObject({ outcome: 'SUPPORTED', correctionState: 'COUNTS', corrections: [{ id: body.data.contest.basis.correctionId }] });
  });

  it('a value the page does not say: the result stands, and one answer of the second officer settles both', async () => {
    const { asRead } = await pair();
    const { body } = await contest(asRead, 'CONTRADICTED', wrongValue(asRead, '1,24,900.00'));
    const made = body.data.contest;
    expect(made).toMatchObject({ state: 'DIFFER', secondOfficer: 'WAITING', recheck: { answer: 'RESULT_STANDS', outcome: 'SUPPORTED' } });
    expect((await waiting()).filter((one) => [made.id, made.basis.correctionId].includes(one.id)).map(({ kind }) => kind)).toEqual(['CORRECTION']);
    as(second);
    expect((await answer(made.id, 'REFUSED')).body.data).toMatchObject({ secondOfficer: 'REFUSED' });
    expect((await call(`/cases/${caseA}/corrections`)).body.data.corrections.find((one: any) => one.id === made.basis.correctionId)).toMatchObject({ secondOfficer: 'REFUSED', counts: false });
  });

  it('another file of the case supports the officer', async () => {
    const [invoice, payment, reply] = [await paper('invoice-kt-204'), await paper('payment-r17'), await paper('supplier-reply-kt-204')];
    const open = await compare(invoice, payment);
    expect(open.outcome).toBe('INCONCLUSIVE');
    const basis = { kind: 'OTHER_FILE', evidenceFileId: reply, place: { page: 1 } };
    // Nobody has recorded yet who sent it, so it settles nothing.
    const before = (await contest(open, 'SUPPORTED', basis)).body.data.contest;
    expect(before).toMatchObject({ state: 'DIFFER', recheck: { answer: 'CANNOT_BE_SETTLED', outcome: 'UNVERIFIED', nextStep: expect.stringContaining('who sent the reply') } });

    const other = await compare(await paper('invoice-kt-204'), payment);
    await call(`/cases/${caseA}/evidence/${reply}/authority`, { state: 'AUTHENTICATED', how: 'Called the number in the register' });
    const { contest: made } = (await contest(other, 'SUPPORTED', basis)).body.data;
    expect(made).toMatchObject({ state: 'AGREED', secondOfficer: 'NOT_NEEDED', recheck: { answer: 'AGREES_WITH_OFFICER', outcome: 'SUPPORTED' }, basis: { evidenceFileId: reply, locator: { page: 1 } } });
    expect(step(made, /other file/)).toMatchObject({ found: 'INR 1,23,900.00', places: [{ evidenceFileId: reply, locator: { page: 1 } }] });
    expect(await seen(other.id)).toMatchObject({ outcome: 'INCONCLUSIVE' });
  });

  it('a file of another case, one that was not scanned, and the FIR are refused as a basis', async () => {
    const { asRead, reply } = await pair();
    const before = await db.checkRun.count();
    const basis = (evidenceFileId: string, page = 1) => ({ kind: 'OTHER_FILE', evidenceFileId, place: { page } });
    const change = async (data: object) => {
      const id = await paper('supplier-reply-kt-204');
      await db.evidenceFile.update({ where: { id }, data });
      return id;
    };
    const elsewhere = await paper('supplier-reply-kt-204');
    const own = (await db.case.findUniqueOrThrow({ where: { id: caseA } }));
    await db.case.create({ data: { ...own, narrative: 'other', id: `${tag}-b`, firNumber: `${tag}-b`, fieldProvenance: undefined } as any });
    await db.evidenceFile.update({ where: { id: elsewhere }, data: { caseId: `${tag}-b` } });
    expect((await contest(asRead, 'CONTRADICTED', basis(elsewhere))).status).toBe(404);
    await db.evidencePage.deleteMany({ where: { evidenceFileId: elsewhere } });
    await db.evidenceFile.delete({ where: { id: elsewhere } });
    await db.case.delete({ where: { id: `${tag}-b` } });

    for (const [id, why] of [
      [await change({ sourceType: 'FIR' }), 'it says what has to be proved, so it cannot be used as proof'],
      [await paper('supplier-reply-kt-204', { check: { isFir: true } }), 'looks like an FIR, so it cannot be used as proof'],
    ] as const) {
      const fir = await contest(asRead, 'CONTRADICTED', basis(id));
      expect([fir.status, fir.body.message]).toEqual([400, expect.stringContaining(why)]);
    }
    expect((await contest(asRead, 'CONTRADICTED', basis(await change({ scanStatus: 'PENDING_SCAN' })))).status).toBe(409);
    expect((await contest(asRead, 'CONTRADICTED', basis(reply))).status).toBe(400);
    expect((await contest(asRead, 'CONTRADICTED', basis(await paper('supplier-reply-kt-204'), 7))).status).toBe(400);
    expect(await db.checkRun.count()).toBe(before);
  });

  it('what an officer knows from outside is kept and settles nothing', async () => {
    const { asRead } = await pair();
    const { body } = await contest(asRead, 'CONTRADICTED', { kind: 'OUTSIDE_KNOWLEDGE', statement: 'The supplier told me another sum', how: 'A call' });
    expect(body.data.contest).toMatchObject({
      state: 'DIFFER', secondOfficer: 'WAITING', basis: { text: expect.stringContaining('The supplier told me another sum') },
      recheck: { answer: 'CANNOT_BE_SETTLED', because: expect.stringContaining('cannot be checked here'), nextStep: expect.stringContaining('written confirmation from the supplier') },
    });
    expect(await seen(asRead.id)).toMatchObject({ outcome: 'SUPPORTED' });
  });

  it('a requirement of the rule that is met keeps the result, and only those of the rule can be named', async () => {
    const { asRead } = await pair();
    expect(asRead.requirements.map(({ id }: any) => id)).toEqual(['meaning', 'invoiceId', 'revision', 'issuer', 'invoiceDate', 'currency', 'taxScope', 'rounding', 'pages']);
    expect((await contest(asRead, 'INCONCLUSIVE', { kind: 'RULE_DOES_NOT_FIT', requirement: 'weather' })).status).toBe(400);
    const { body } = await contest(asRead, 'INCONCLUSIVE', { kind: 'RULE_DOES_NOT_FIT', requirement: 'revision' });
    expect(body.data.contest).toMatchObject({ state: 'DIFFER', recheck: { answer: 'RESULT_STANDS', because: expect.stringContaining('"Same revision" is met') } });
  });

  it('stored bytes that changed are an error and no answer, and the check can be sent again', async () => {
    const { invoice, asRead } = await pair();
    const bytes = store.get(invoice)!;
    store.set(invoice, Buffer.from('something else'));
    const broken = await contest(asRead, 'CONTRADICTED', calculation('2 + 2 = 5'));
    expect(broken.body.data.contest).toMatchObject({ recheck: null, state: 'BROKE_OFF', secondOfficer: 'NOT_NEEDED', error: expect.stringContaining('fingerprint has changed') });
    expect(await seen(asRead.id)).toMatchObject({ outcome: 'SUPPORTED' });

    store.set(invoice, bytes);
    const again = await contest(asRead, 'CONTRADICTED', calculation('2 + 2 = 5'), { expectedContests: 1 });
    expect(again.body.data).toMatchObject({ answeredBefore: false, contest: { id: broken.body.data.contest.id, error: null, recheck: { answer: 'RESULT_STANDS' } } });
    expect((await seen(asRead.id)).contests).toHaveLength(1);
  });

  it('the same basis gives the earlier answer, a new one is checked, and of two at once one is refused with 409', async () => {
    const { asRead } = await pair();
    const first = (await contest(asRead, 'CONTRADICTED', calculation('2 + 2 = 5'))).body.data.contest;
    const runs = await db.checkRun.count();
    as(second);
    const again = await contest(asRead, 'CONTRADICTED', calculation('2 + 2 = 5'));
    expect([again.status, again.body.data]).toEqual([200, { answeredBefore: true, contest: first }]);
    expect(await db.checkRun.count()).toBe(runs);
    // Without having seen the first one, a new view is refused.
    expect((await contest(asRead, 'CONTRADICTED', calculation('3 + 3 = 7'))).status).toBe(409);

    const both = await Promise.all([calculation('3 + 3 = 7'), calculation('4 + 4 = 9')].map((basis) => contest(asRead, 'CONTRADICTED', basis, { expectedContests: 1 })));
    expect(both.map(({ status }) => status).sort()).toEqual([201, 409]);
    const { contests } = await seen(asRead.id);
    expect(contests.map(({ standing, secondOfficer }: any) => [standing, secondOfficer])).toEqual([['FOLLOWED', 'NOT_ANSWERED'], ['STANDS', 'WAITING']]);
    expect((await answer(first.id, 'REFUSED')).status).toBe(409);
    expect((await contest(asRead, 'SUPPORTED', calculation('5 + 5 = 11'), { expectedContests: 2 })).status).toBe(400);
    expect((await contest(asRead, 'CONTRADICTED', calculation('process.exit()'), { expectedContests: 2 })).status).toBe(400);
  });

  it('goes into the export with the first result, the view of the officer and the answer', async () => {
    const { invoice, reply, asRead } = await pair();
    const { contest: made } = (await contest(asRead, 'CONTRADICTED', calculation('2 + 2 = 5'))).body.data;
    as(officer, 'SUPERVISOR');
    const asked = await call(`/cases/${caseA}/export`, { filters: { evidenceIds: [invoice, reply] } });
    expect(asked.status).toBe(201);
    const files = await unzip((await call(`/cases/${caseA}/export/${asked.body.data.id}/download`)).bytes);
    const packaged = JSON.parse(files.get('comparisons.json')!.toString());
    expect(packaged.findings.find((one: any) => one.id === asRead.id)).toMatchObject({
      outcome: 'SUPPORTED',
      contests: [{
        says: 'CONTRADICTED', reason: 'I looked at the papers', by: 'Test officer', basis: { kind: 'CALCULATION', text: expect.stringContaining('2 + 2 = 5') }, state: 'DIFFER', secondOfficer: 'WAITING',
        recheck: { answer: 'RESULT_STANDS', because: made.recheck.because, steps: expect.arrayContaining([expect.objectContaining({ found: expect.stringContaining('2 + 2 = 4, not 5') })]) },
      }],
    });
    expect(packaged.findings.every((one: any) => one.run.method !== 'contest-recheck')).toBe(true);
  });
}
