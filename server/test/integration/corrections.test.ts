/** Needs a Postgres with the migrations applied: set PGVECTOR_TEST_URL. Its own rows are removed at the end. */
import { describe, expect, it } from 'bun:test';
import { secretsIn, unzip } from '../helpers/archive.js';
import { reviewScenario } from './review.scenario.js';

const url = Bun.env.PGVECTOR_TEST_URL;

if (!url) {
  describe.skip('Corrections in review and the second officer (set PGVECTOR_TEST_URL)', () => {
    it('runs against a real Postgres', () => {});
  });
} else {
  const { db, audited, tag, officer, second, viewer, stranger, caseA, as, call, paper, compare, pair, invoiceClaim, correct, results, answer, accept, waiting, refusedBy } = await reviewScenario(url, 'correction');
  type Words = Array<{ text: string }>;

  it('the check says 2+2=4 and the inspector says 2+2=5: the correction waits for a second officer, who refuses it, and the result stays', async () => {
    const { invoice, asRead } = await pair();
    expect(asRead).toMatchObject({ outcome: 'SUPPORTED', basis: 'AS_READ', corrections: [], correctionState: null });
    const untouched = await db.finding.findUniqueOrThrow({ where: { id: asRead.id }, include: { sources: true, run: true } });

    // The paper says 1,23,900.00 in its text and in its picture. The inspector says something else.
    const made = await correct(asRead, 'Rs. 1,24,900.00');
    expect(made.status).toBe(201);
    const { correction } = made.body.data;
    expect(correction).toMatchObject({
      field: 'total', read: '123900.00', corrected: '124900.00', typed: 'Rs. 1,24,900.00', by: { id: officer, name: 'Test officer' }, standing: 'STANDS', secondOfficer: 'WAITING', counts: false,
      comparison: { state: 'DOES_NOT_MATCH', code: 'BOTH_SAY_OTHERWISE' }, locator: { evidenceFileId: invoice, kind: 'page', page: 1 },
    });

    let now = await results(invoice);
    expect(now.asRead).toMatchObject({ id: asRead.id, outcome: 'SUPPORTED', run: { id: asRead.run.id, replaced: false } });
    expect(now.corrected).toMatchObject({
      outcome: 'CONTRADICTED', basis: 'WITH_CORRECTION', correctionState: 'WAITING', corrections: [{ id: correction.id }],
      detail: { asRead: { findingId: asRead.id, outcome: 'SUPPORTED' }, arithmetic: { operation: 'INR 1,24,900.00 - INR 1,23,900.00 = INR 1,000.00' } },
      nextStep: expect.stringContaining('second officer'),
    });
    // The run names the correction among what it rests on.
    expect(now.corrected.sources.map((source: any) => source.claim.id)).toContain(correction.id);
    expect(now.corrected.conflicts[0].values[0].text).toContain('as an officer corrected it');

    // Accepting what rests on it does not make it count.
    expect((await accept(invoice, now.corrected.id, 'I am sure')).status).toBe(201);
    now = await results(invoice);
    expect(now.corrected).toMatchObject({ decisionInForce: null, reviews: [{ decision: 'ACCEPTED', secondOfficer: 'WAITING' }] });
    expect((await waiting()).filter((one) => [correction.id, now.corrected.reviews[0].id].includes(one.id)).map((one) => [one.kind, one.mayAnswer])).toEqual([['CORRECTION', false], ['DECISION', false]]);

    // Not the same officer: not over the API, and not in the database.
    expect((await answer(correction.id, 'CONFIRMED')).status).toBe(403);
    expect((await call(`/reviews/${now.corrected.reviews[0].id}/second-review`, { answer: 'CONFIRMED', reason: 'I am sure' })).status).toBe(403);
    const { runId } = await db.claim.findUniqueOrThrow({ where: { id: correction.id } });
    const row = { caseId: caseA, officerRunId: runId, authorId: officer, officerId: officer, answer: 'CONFIRMED' as const, reason: 'I am sure' };
    expect(await refusedBy(db.secondReview.create({ data: row }))).toBe('second_review_by_somebody_else');
    // Nor by naming somebody else as the author.
    expect(await refusedBy(db.secondReview.create({ data: { ...row, authorId: second } }))).toStartWith('second_review_officerRunId');

    as(second);
    expect((await waiting()).find((one) => one.id === correction.id)).toMatchObject({ mayAnswer: true, by: { name: 'Test officer' } });
    expect((await answer(correction.id, 'REFUSED', 'The page says 1,23,900')).status).toBe(201);
    expect((await answer(correction.id, 'CONFIRMED')).status).toBe(409);
    now = await results(invoice);
    expect(now.corrected).toMatchObject({ outcome: 'CONTRADICTED', correctionState: 'REFUSED', decisionInForce: null, corrections: [{ counts: false, secondOfficer: 'REFUSED', answer: { answer: 'REFUSED', reason: 'The page says 1,23,900', by: { id: second } } }] });
    expect(now.asRead).toMatchObject({ id: asRead.id, outcome: 'SUPPORTED', run: { replaced: false }, sourcesReplaced: false });
    expect(await db.finding.findUniqueOrThrow({ where: { id: asRead.id }, include: { sources: true, run: true } })).toEqual(untouched);

    expect(await refusedBy(db.secondReview.updateMany({ where: { officerRunId: runId }, data: { answer: 'CONFIRMED' } }))).toBe('append-only');
    expect(await refusedBy(db.secondReview.deleteMany({ where: { officerRunId: runId } }))).toBe('append-only');
    expect(audited).toContainEqual(expect.objectContaining({ action: 'WRITE', userId: second, caseId: caseA, metadata: expect.objectContaining({ change: 'second-review', answer: 'REFUSED' }) }));
    expect(JSON.stringify(audited)).not.toMatch(/1,24,900|124900|I read the page|I am sure|The page says/);
  });

  it('an honest correction of a misreading matches the page and needs no second officer', async () => {
    // The text of the file says 1,28,900.00 and its picture 1,23,900.00.
    const { invoice, asRead } = await pair({ text: { '1,23,900.00': '1,28,900.00' } });
    expect(asRead).toMatchObject({ outcome: 'INCONCLUSIVE', detail: { reasons: [{ code: 'PAGES_NOT_CERTAIN' }] } });

    const { status, body } = await correct(asRead, '1,23,900');
    expect(status).toBe(201);
    expect(body.data.correction).toMatchObject({ read: '128900.00', corrected: '123900.00', comparison: { state: 'MATCHES', text: 'Rs. 1,28,900.00', picture: '1,23,900.00' }, secondOfficer: 'NOT_NEEDED', counts: true });
    const now = await results(invoice);
    expect(now.corrected).toMatchObject({ outcome: 'SUPPORTED', correctionState: 'COUNTS', detail: { reasons: [], asRead: { outcome: 'INCONCLUSIVE' } } });
    expect(now.asRead).toMatchObject({ id: asRead.id, outcome: 'INCONCLUSIVE' });
    // The reading itself is as it was.
    expect(invoiceClaim(now.asRead)).toEqual(invoiceClaim(asRead));

    expect((await accept(invoice, now.corrected.id, 'Both agree')).status).toBe(201);
    expect((await results(invoice)).corrected).toMatchObject({ decisionInForce: 1, reviews: [{ secondOfficer: 'NOT_NEEDED' }] });
    expect((await waiting()).some((one) => one.id === body.data.correction.id)).toBe(false);
    as(second);
    expect((await answer(body.data.correction.id, 'CONFIRMED')).status).toBe(409);
  });

  it('a value that stands elsewhere on the page, and a page nobody could read, need a second officer', async () => {
    const { asRead } = await pair();
    // 1,05,000.00 is printed on this page, as the total before tax.
    const elsewhere = await correct(asRead, '1,05,000.00', { place: { page: 1, rect: null } });
    expect(elsewhere.body.data.correction).toMatchObject({ comparison: { state: 'NOT_COMPARED', code: 'OTHER_PLACE' }, secondOfficer: 'WAITING' });

    const other = await pair({ check: { notCompared: 'no_text', fromPicture: true } });
    await db.evidencePage.updateMany({ where: { evidenceFileId: other.invoice }, data: { words: [] } });
    const unread = await compare(other.invoice, other.reply);
    expect(unread.outcome).toBe('INCONCLUSIVE');
    const typed = await correct(unread, '1,23,900.00', { place: { page: 1, rect: null } });
    expect(typed.body.data.correction).toMatchObject({ read: null, comparison: { state: 'NOT_COMPARED', code: 'PAGE_NOT_READ' }, secondOfficer: 'WAITING' });
    as(second);
    expect((await answer(typed.body.data.correction.id, 'CONFIRMED')).status).toBe(201);
    // Confirmed, and still not more than the rule can say: the other details of the page are not known.
    expect((await results(other.invoice)).corrected).toMatchObject({ outcome: 'INCONCLUSIVE', correctionState: 'COUNTS' });
  });

  it('a correction made without having seen a newer one, or a newer reading, is refused with 409', async () => {
    const { invoice, reply, asRead } = await pair();
    const first = (await correct(asRead, '1,24,900.00')).body.data.correction;
    expect((await correct(asRead, '1,25,900.00')).status).toBe(409);
    expect(await Promise.all([correct(asRead, '1,25,900.00', { expected: first.id }), correct(asRead, '1,26,900.00', { expected: first.id })].map(async (sent) => (await sent).status)).then((all) => all.sort())).toEqual([201, 409]);
    expect((await call(`/cases/${caseA}/corrections`)).body.data.corrections.find((one: any) => one.id === first.id).standing).toBe('REPLACED');
    as(second);
    expect((await answer(first.id, 'CONFIRMED')).status).toBe(409);

    // Read again, with another result: what was corrected is no longer what was read.
    as(officer);
    const page = await db.evidencePage.findFirstOrThrow({ where: { evidenceFileId: invoice } });
    await db.evidencePage.updateMany({ where: { evidenceFileId: invoice }, data: { words: (page.words as Words).map((word) => ({ ...word, text: word.text === '1,23,900.00' ? '1,29,900.00' : word.text })) } });
    expect((await correct(asRead, '1,23,900.00', { expected: null })).status).toBe(409);
    await compare(invoice, reply);
    const open = (await call(`/cases/${caseA}/corrections`)).body.data;
    expect(open.corrections.filter((one: any) => one.evidenceFileId === invoice).map((one: any) => one.standing).sort()).toEqual(['OUTDATED', 'REPLACED']);
    expect(open.waiting.some((one: any) => one.correction?.evidenceFileId === invoice)).toBe(false);
  });

  it('is refused when the value cannot be read, is what was read, or names a page the file does not have', async () => {
    const { asRead } = await pair();
    const before = await db.checkRun.count();
    expect((await correct(asRead, 'about a lakh')).status).toBe(400);
    expect((await correct(asRead, '123900')).status).toBe(400);
    expect((await correct(asRead, 'USD 1,24,900.00')).status).toBe(400);
    expect((await correct(asRead, '1,24,900.00', { place: { page: 9, rect: null } })).status).toBe(400);
    expect((await correct(asRead, '1,24,900.00', { why: ' ' })).status).toBe(400);
    expect((await call('/claims/nothing/corrections', { field: 'total', value: '1', place: { page: 1, rect: null }, why: 'x', expected: null })).status).toBe(404);
    expect(await db.checkRun.count()).toBe(before);
  });

  it('rights are looked at again for every step, so one withdrawn between correction and confirmation stops it', async () => {
    const { invoice, asRead } = await pair();
    for (const id of [viewer, stranger]) {
      as(id);
      expect((await correct(asRead, '1,24,900.00')).status).toBe(403);
    }
    as(officer);
    const { correction } = (await correct(asRead, '1,24,900.00')).body.data;
    for (const id of [viewer, stranger]) {
      as(id);
      expect((await answer(correction.id, 'CONFIRMED')).status).toBe(403);
      expect((await call(`/corrections/${correction.id}/withdraw`, { reason: 'x' })).status).toBe(403);
    }
    as(viewer);
    expect((await waiting()).find((one) => one.id === correction.id)).toMatchObject({ mayAnswer: false });

    await db.caseAssignment.updateMany({ where: { caseId: caseA, userId: second }, data: { revokedAt: new Date() } });
    as(second);
    expect((await answer(correction.id, 'CONFIRMED')).status).toBe(403);
    as(officer);
    expect((await results(invoice)).corrected).toMatchObject({ correctionState: 'WAITING', corrections: [{ answer: null }] });
    as(second);
    await db.caseAssignment.updateMany({ where: { caseId: caseA, userId: second }, data: { revokedAt: null } });
    expect((await answer(correction.id, 'CONFIRMED')).status).toBe(201);
    expect((await results(invoice)).corrected).toMatchObject({ outcome: 'CONTRADICTED', correctionState: 'COUNTS', corrections: [{ secondOfficer: 'CONFIRMED', counts: true }] });
  });

  it('is withdrawn by its author only, with a reason, and the checks run again without it', async () => {
    const { invoice, asRead } = await pair();
    const { correction } = (await correct(asRead, '1,24,900.00')).body.data;
    const issuer = (await correct(asRead, 'Kaveri Tools', { field: 'issuer', place: { page: 1, rect: null } })).body.data.correction;
    expect((await results(invoice)).corrected).toMatchObject({ outcome: 'INCONCLUSIVE', corrections: expect.arrayContaining([expect.objectContaining({ id: correction.id }), expect.objectContaining({ id: issuer.id })]) });

    as(second);
    expect((await call(`/corrections/${correction.id}/withdraw`, { reason: 'Not mine' })).status).toBe(403);
    as(officer);
    expect((await call(`/corrections/${issuer.id}/withdraw`, { reason: 'I misread the name' })).status).toBe(201);
    // The other correction still stands, so there is a new result with that one alone.
    expect((await results(invoice)).corrected).toMatchObject({ outcome: 'CONTRADICTED', corrections: [{ id: correction.id }] });
    expect((await call(`/corrections/${correction.id}/withdraw`, { reason: 'I misread the page' })).status).toBe(201);
    expect((await call(`/corrections/${correction.id}/withdraw`, { reason: 'again' })).status).toBe(409);
    const now = await results(invoice);
    expect(now.asRead).toMatchObject({ id: asRead.id, outcome: 'SUPPORTED', run: { replaced: false } });
    expect(now.corrected).toMatchObject({ correctionState: 'NO_LONGER', corrections: [{ standing: 'WITHDRAWN', withdrawn: { reason: 'I misread the page' } }] });
    expect((await call(`/findings/${now.corrected.id}/reviews`, { decision: 'ACCEPTED', reason: 'x', expectedReviews: 0 })).status).toBe(409);
    as(second);
    expect((await answer(correction.id, 'CONFIRMED')).status).toBe(409);
    expect((await waiting()).some((one) => one.id === correction.id)).toBe(false);
    // Nothing is gone: both corrections and both withdrawals are on record.
    expect(await db.checkRun.count({ where: { caseId: caseA, topic: { startsWith: `correction:${invoice}:` } } })).toBe(4);

    // It can be made again after that.
    as(officer);
    expect((await correct(asRead, '1,24,900.00')).status).toBe(201);
  });

  it('a decision that sets aside what the rule found counts only once another officer confirms it', async () => {
    const { asRead } = await pair();
    const decide = (decision: string, expectedReviews: number) => call(`/findings/${asRead.id}/reviews`, { decision, reason: `Reason ${expectedReviews}`, expectedReviews });
    const now = async () => (await call(`/findings/${asRead.id}`)).body.data;
    expect((await decide('ACCEPTED', 0)).status).toBe(201);
    expect((await decide('DISMISSED', 1)).status).toBe(201);
    let finding = await now();
    expect(finding).toMatchObject({ outcome: 'SUPPORTED', decisionInForce: 1, reviews: [{ secondOfficer: 'NOT_NEEDED' }, { secondOfficer: 'WAITING' }], nextStep: expect.stringContaining('second officer') });
    const own = { caseId: caseA, reviewEventId: finding.reviews[1].id, authorId: officer, officerId: officer, answer: 'CONFIRMED' as const, reason: 'x' };
    expect(await refusedBy(db.secondReview.create({ data: own }))).toBe('second_review_by_somebody_else');

    as(second);
    expect((await call(`/reviews/${finding.reviews[0].id}/second-review`, { answer: 'CONFIRMED', reason: 'x' })).status).toBe(409);
    expect((await call(`/reviews/${finding.reviews[1].id}/second-review`, { answer: 'CONFIRMED', reason: ' ' })).status).toBe(400);
    const both = await Promise.all((['CONFIRMED', 'REFUSED'] as const).map((given) => call(`/reviews/${finding.reviews[1].id}/second-review`, { answer: given, reason: 'Looked at it' })));
    expect(both.map(({ status }) => status).sort()).toEqual([201, 409]);
    finding = await now();
    expect(finding.decisionInForce).toBe(finding.reviews[1].answer.answer === 'CONFIRMED' ? 2 : 1);

    // A decision that was followed by another one is no longer open.
    as(officer);
    expect((await decide('DISMISSED', 2)).status).toBe(201);
    const { reviews } = await now();
    expect((await decide('NEEDS_MORE', 3)).status).toBe(201);
    as(second);
    expect((await call(`/reviews/${reviews[2].id}/second-review`, { answer: 'CONFIRMED', reason: 'x' })).status).toBe(409);
    expect(await now()).toMatchObject({ decisionInForce: 4 });
  });

  it('a dismissal of a result that decided nothing needs nobody else', async () => {
    const [invoice, payment] = [await paper('invoice-r17'), await paper('payment-r17')];
    const open = await compare(invoice, payment);
    expect(open.outcome).toBe('INCONCLUSIVE');
    expect((await call(`/findings/${open.id}/reviews`, { decision: 'DISMISSED', reason: 'A part payment', expectedReviews: 0 })).status).toBe(201);
    expect((await call(`/findings/${open.id}`)).body.data).toMatchObject({ decisionInForce: 1, reviews: [{ secondOfficer: 'NOT_NEEDED' }] });
  });

  it('goes into the export with both results and the second officer, and without the protected name', async () => {
    const { invoice, reply, asRead } = await pair();
    await db.person.create({ data: { id: `${tag}-person`, fullName: 'Kaveri Tools' } });
    await db.personCase.create({ data: { personId: `${tag}-person`, caseId: caseA, role: 'VICTIM', sensitivity: 'VICTIM_SEXUAL_OFFENCE' } });
    const made = await correct(asRead, 'Kaveri Tools and Son', { field: 'issuer', place: { page: 1, rect: null }, why: 'Kaveri Tools told me so' });
    expect(made.status).toBe(201);
    expect(JSON.stringify(made.body)).not.toMatch(/kaveri/i);
    await call(`/findings/${(await results(invoice)).corrected.id}/reviews`, { decision: 'ACCEPTED', reason: 'Seen', expectedReviews: 0 });

    as(officer, 'SUPERVISOR');
    const asked = await call(`/cases/${caseA}/export`, { filters: { evidenceIds: [invoice, reply] } });
    expect(asked.status).toBe(201);
    const zip = (await call(`/cases/${caseA}/export/${asked.body.data.id}/download`)).bytes;
    expect(await secretsIn(zip, ['Kaveri'])).toEqual([]);
    const packaged = JSON.parse((await unzip(zip)).get('comparisons.json')!.toString());
    expect(packaged.version).toBe('2');
    const [corrected, original] = ['WITH_CORRECTION', 'AS_READ'].map((basis) => packaged.findings.find((finding: any) => finding.basis === basis && !finding.replaced));
    expect(original).toMatchObject({ id: asRead.id, outcome: 'SUPPORTED', corrections: [], asRead: null });
    expect(corrected).toMatchObject({
      title: expect.stringContaining('with the officer\'s correction'), outcome: 'INCONCLUSIVE', correctionState: 'WAITING', decisionInForce: null, asRead: { findingId: asRead.id, outcome: 'SUPPORTED' },
      corrections: [{
        what: 'Issuer', corrected: '[Protected person 1] and Son', why: '[Protected person 1] told me so', by: 'Test officer', place: 'page 1',
        comparison: { state: 'DOES_NOT_MATCH' }, secondOfficer: 'WAITING', answer: null, counts: false,
      }],
      decisions: [{ decision: 'ACCEPTED', secondOfficer: 'WAITING', answer: null }],
    });
    await db.personCase.deleteMany({ where: { personId: `${tag}-person` } });
  });
}
