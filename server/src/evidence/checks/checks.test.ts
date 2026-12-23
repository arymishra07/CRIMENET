/** Which answers of two checks contradict each other, and what stands above the list. Pure rules: no database. */
import { describe, expect, it } from 'bun:test';
import type { FindingView } from '../../provenance/provenance.schemas.js';
import { CLASHES, clashesOf, withDecisions, type Answer, type Question } from './clashes.js';
import { CHECK_STATES, type CheckState, type Headline } from './checks.schemas.js';
import { headlineOf, type Counted } from './headline.js';
import { answersOfResults, resultEntry } from './results.js';

const at = '2026-12-22T06:00:00.000Z';
const side = (id: string, file = 'bill') => ({
  id, file, check: 'A check', text: 'It says something.', read: null, place: { part: 'TEXT' as const, evidenceFileId: file, page: null }, at, rule: null, results: [] as string[],
});
const both = (question: Question, first: unknown, second: unknown) =>
  [{ ...side('one'), question, about: 'same', says: first }, { ...side('two'), question, about: 'same', says: second }] as unknown as [Answer, Answer];
const asked = (answers: Answer[]) => clashesOf(answers).map(({ kind }) => kind);

const RECT: [number, number, number, number] = [100, 100, 160, 112];
const table: Array<[string, Question, unknown, unknown, boolean]> = [
  ['the signed part holds and the file was changed afterwards', 'AS_SIGNED', 'UNCHANGED', 'CHANGED', true],
  ['the same bytes here, another fingerprint in the ledger', 'AS_RECEIVED', 'SAME', 'OTHER', true],
  ['one paper agrees and another does not', 'VALUE_AGREES', 'YES', 'NO', true],
  ['two papers agree', 'VALUE_AGREES', 'YES', 'YES', false],
  ['two papers do not agree with it', 'VALUE_AGREES', 'NO', 'NO', false],
  ['a copy with another total', 'TOTAL_OF_PAPER', { amount: '49900.00', unit: 'INR' }, { amount: '94900.00', unit: 'INR' }, true],
  ['a copy with the same total', 'TOTAL_OF_PAPER', { amount: '49900.00', unit: 'INR' }, { amount: '49900.00', unit: 'INR' }, false],
  ['a copy with the same number in another currency', 'TOTAL_OF_PAPER', { amount: '49900.00', unit: 'INR' }, { amount: '49900.00', unit: 'USD' }, true],
  ['a copy whose currency is not known', 'TOTAL_OF_PAPER', { amount: '49900.00', unit: 'INR' }, { amount: '49900.00', unit: null }, false],
  ['the value that was used is read in two ways', 'PAGE_SAYS', { used: RECT }, { differs: [150, 101, 170, 111], oneOnly: false }, true],
  ['another value on that page is read in two ways', 'PAGE_SAYS', { used: RECT }, { differs: [300, 400, 360, 412], oneOnly: false }, false],
  ['it is not known where on the page they differ', 'PAGE_SAYS', { used: RECT }, { differs: null, oneOnly: false }, true],
  ['the value that was used stands in the text only', 'PAGE_SAYS', { used: RECT }, { differs: RECT, oneOnly: true }, true],
  ['a value somewhere on the page stands in one reading only', 'PAGE_SAYS', { used: null }, { differs: RECT, oneOnly: true }, false],
  ['two results use the page', 'PAGE_SAYS', { used: RECT }, { used: RECT }, false],
  ['made an hour after it was collected', 'WHEN_MADE', { made: 3_600_000 }, { collected: 0 }, true],
  ['made within the tolerance of clocks', 'WHEN_MADE', { made: 240_000 }, { collected: 0 }, false],
  ['made before it was collected', 'WHEN_MADE', { made: 0 }, { collected: 3_600_000 }, false],
  ['a result names a file that is locked now', 'MAY_BE_USED', 'NAMED', 'LOCKED', true],
  ['a result rests on a file that is locked now', 'MAY_BE_USED', 'SPEAKS', 'LOCKED', true],
  ['a result rests on an FIR', 'MAY_BE_USED', 'SPEAKS', 'FIR', true],
  ['a result is about what the FIR says', 'MAY_BE_USED', 'NAMED', 'FIR', false],
  ['a locked FIR', 'MAY_BE_USED', 'LOCKED', 'FIR', false],
  ['an officer calls it an FIR and the form was not found', 'IS_FIR', 'YES', 'NO', true],
];

describe('the table of clashes', () => {
  for (const [name, question, first, second, clash] of table) {
    it(`${clash ? 'a clash' : 'no clash'}: ${name}, in either order`, () => {
      const [a, b] = both(question, first, second);
      expect([asked([a, b]), asked([b, a])]).toEqual(clash ? [[question], [question]] : [[], []]);
      expect(clashesOf([a, b]).map(({ key }) => key)).toEqual(clashesOf([b, a]).map(({ key }) => key));
    });
  }

  it('has a row in that test for every question, and asks each in plain words', () => {
    expect(new Set(table.filter(([, , , , clash]) => clash).map(([, question]) => question))).toEqual(new Set(Object.keys(CLASHES) as Question[]));
    for (const { ask, why } of Object.values(CLASHES)) {
      expect(ask.endsWith('?')).toBe(true);
      expect(`${ask} ${why}`).not.toMatch(/genuine|authentic|verified|\bsafe\b|score|%/i);
    }
  });

  it('does not set checks against each other that answer different questions', () => {
    const [signed] = both('AS_SIGNED', 'UNCHANGED', 'UNCHANGED');
    const [, total] = both('VALUE_AGREES', 'NO', 'NO');
    expect(asked([signed, total])).toEqual([]);
    const [, other] = both('VALUE_AGREES', 'YES', 'NO');
    expect(asked([{ ...both('VALUE_AGREES', 'YES', 'NO')[0] }, { ...other, about: 'another value' } as Answer])).toEqual([]);
  });

  it('gives both answers with their places, and one clash for the same two answers', () => {
    const [a, b] = both('VALUE_AGREES', 'YES', 'NO');
    const [found, ...more] = clashesOf([a, b, a]);
    expect(more).toEqual([]);
    expect(found).toMatchObject({ question: CLASHES.VALUE_AGREES.ask, why: expect.stringContaining('.'), sides: [{ text: a.text, place: a.place }, { text: b.text, place: b.place }], state: 'OPEN' });
  });

  it('says so when two versions of one rule gave the two answers', () => {
    const [a, b] = both('VALUE_AGREES', 'YES', 'NO');
    const of = (first: string, second: string) => clashesOf([{ ...a, rule: { id: 'R', version: first } }, { ...b, rule: { id: 'R', version: second } }] as Answer[])[0]!.why;
    expect(of('1', '2')).toContain('two versions of the rule');
    expect(of('2', '2')).not.toContain('two versions of the rule');
  });
});

type Result = Partial<Omit<FindingView, 'run'>> & { run?: Partial<FindingView['run']> };
let made = 0;
/** One comparison of an invoice with another paper, as the views give it. */
function result({ run, ...over }: Result = {}, other = 'reply'): FindingView {
  const id = `f${++made}`;
  const seen = (kind: string, evidenceFileId: string, page: number) => ({
    role: kind === 'invoice_total' ? 'SUBJECT' : over.outcome === 'CONTRADICTED' ? 'CONTRADICTS' : 'SUPPORTS',
    claim: { kind, observations: [{ kind, evidenceFileId, rawValue: '49,900.00', locator: { kind: 'page', page, rect: RECT, evidenceFileId } }] },
  });
  return {
    id, ruleId: 'FIN-INVOICE-TOTAL', outcome: 'SUPPORTED', scope: { checked: 'invoice_total', invoiceId: 'KT-204' }, detail: { rule: { version: '2' } }, basis: 'AS_READ', corrections: [], correctionState: null,
    sourcesReplaced: false, firPart: null, sources: [seen('invoice_total', 'bill', 3), seen('supplier_confirmed_total', other, 1)], reviews: [], decisionInForce: null, contests: [], ...over,
    run: { id, topic: `t:${id}`, method: 'exact-amounts', methodVersion: '2', replaced: false, finishedAt: at, ...run },
  } as unknown as FindingView;
}
const decided = (decision: string, over: object = {}) => ({
  reviews: [{ id: 'd', sequence: 1, decision, reason: 'I asked the supplier', createdAt: at, reviewer: { id: 'o', name: 'Ravi Nair' }, secondOfficer: 'NOT_NEEDED', answer: null, clashesSeen: [], ...over }] as never, decisionInForce: 1,
});
const against = (...findings: FindingView[]) => clashesOf(answersOfResults(findings)).map(({ kind }) => kind);

describe('results of comparisons', () => {
  it('two on the same value with opposite outcomes are a clash, whatever paper was beside it', () => {
    const [good, bad] = [result(), result({ outcome: 'CONTRADICTED' }, 'payment')];
    expect([against(good, bad), against(bad, good)]).toEqual([['VALUE_AGREES'], ['VALUE_AGREES']]);
    expect(clashesOf(answersOfResults([good, bad]))[0]!.results.sort()).toEqual([good.id, bad.id].sort());
  });

  it('two on different values are none', () => {
    const subject = { scope: { checked: 'closing_balance' } };
    expect(against(result(), result({ outcome: 'CONTRADICTED', ...subject } as Result))).toEqual([]);
  });

  const quiet: Array<[string, Result]> = [
    ['was dismissed', decided('DISMISSED')],
    ['was replaced by a newer run', { run: { replaced: true } }],
    ['rests on a correction that was taken back', { basis: 'WITH_CORRECTION', correctionState: 'NO_LONGER' }],
    ['rests on a correction that a second officer refused', { basis: 'WITH_CORRECTION', correctionState: 'REFUSED' }],
    ['rests on a correction that waits for a second officer', { basis: 'WITH_CORRECTION', correctionState: 'WAITING' }],
    ['could not decide', { outcome: 'INCONCLUSIVE' }],
  ];
  for (const [name, over] of quiet) {
    it(`one that ${name} contradicts nothing`, () => expect(against(result(), result({ outcome: 'CONTRADICTED', ...over }))).toEqual([]));
  }

  it('a dismissal that still waits for a second officer changes nothing yet', () => {
    const waits = { ...decided('DISMISSED', { secondOfficer: 'WAITING' }), decisionInForce: null };
    expect(against(result(), result({ outcome: 'CONTRADICTED', ...waits }))).toEqual(['VALUE_AGREES']);
  });

  it('fields beside an authorised reference are compared under the same name only', () => {
    const field = (name: string, outcome: 'SUPPORTED' | 'CONTRADICTED') => result({ outcome, scope: { field: name }, run: { method: 'authorised-reference-check' } });
    expect(against(field('Passport No.', 'SUPPORTED'), field('passport no', 'CONTRADICTED'))).toEqual(['VALUE_AGREES']);
    expect(against(field('Passport No.', 'SUPPORTED'), field('Date of birth', 'CONTRADICTED'))).toEqual([]);
  });

  const states: Array<[string, Result, CheckState | null]> = [
    ['agrees', {}, 'NO_PROBLEM_FOUND'],
    ['does not agree', { outcome: 'CONTRADICTED' }, 'PROBLEM'],
    ['does not agree, and an officer accepted that', { outcome: 'CONTRADICTED', ...decided('ACCEPTED') }, 'PROBLEM'],
    ['does not agree, and a dismissal waits for a second officer', { outcome: 'CONTRADICTED', ...decided('DISMISSED', { secondOfficer: 'WAITING' }), decisionInForce: null }, 'PROBLEM'],
    ['does not agree, and what it rests on was read again', { outcome: 'CONTRADICTED', sourcesReplaced: true }, 'PROBLEM'],
    ['could not decide', { outcome: 'INCONCLUSIVE' }, 'NEEDS_OFFICER'],
    ['has no answer yet', { outcome: 'UNVERIFIED' }, 'NEEDS_OFFICER'],
    ['could not decide, and an officer accepted that', { outcome: 'INCONCLUSIVE', ...decided('ACCEPTED') }, 'NOT_POSSIBLE'],
    ['does not apply', { outcome: 'NOT_APPLICABLE' }, 'NOT_POSSIBLE'],
    ['agrees, and an officer wants more', decided('NEEDS_MORE'), 'NEEDS_OFFICER'],
    ['agrees with a correction that waits', { basis: 'WITH_CORRECTION', correctionState: 'WAITING' }, 'NEEDS_OFFICER'],
    ['agrees, and what it rests on was read again', { sourcesReplaced: true }, 'NOT_FINISHED'],
    ['agrees, and rests on an FIR', { firPart: { counts: false, note: 'x' } }, 'NEEDS_OFFICER'],
    ['agrees, and an officer contests it', { contests: [{ standing: 'STANDS', secondOfficer: 'WAITING', state: 'DIFFER', at }] as never }, 'NEEDS_OFFICER'],
    ['agrees, and a second officer refused the contest', { contests: [{ standing: 'STANDS', secondOfficer: 'REFUSED', state: 'DIFFER', at }] as never }, 'NO_PROBLEM_FOUND'],
    ['was dismissed', { outcome: 'CONTRADICTED', ...decided('DISMISSED') }, null],
    ['was replaced', { run: { replaced: true } }, null],
  ];
  for (const [name, over, state] of states) {
    it(`one that ${name}: ${state ?? 'not listed'}`, () => expect(resultEntry(result(over), 'bill', false)?.state ?? null).toBe(state));
  }

  it('an open question about what was read is answered by a correction that counts', () => {
    expect(resultEntry(result({ outcome: 'INCONCLUSIVE' }), 'bill', true)?.state).toBe('NOT_POSSIBLE');
    // A clear contradiction stays one until it is dismissed, which needs a second officer.
    expect(resultEntry(result({ outcome: 'CONTRADICTED' }), 'bill', true)?.state).toBe('PROBLEM');
  });

  it('a clash is answered once an officer accepted one of its results with the clash in view, and stays in the list', () => {
    const [good, bad] = [result(), result({ outcome: 'CONTRADICTED' }, 'payment')];
    const [clash] = clashesOf(answersOfResults([good, bad]));
    const accepted = (seen: string[], over: object = {}) => ({ ...good, ...decided('ACCEPTED', { clashesSeen: seen.map((key) => ({ key, question: 'x' })) }), ...over }) as FindingView;
    const state = (finding: FindingView) => withDecisions([clash!], [finding, bad])[0];
    expect(state(accepted([]))).toMatchObject({ state: 'OPEN', answer: null });
    expect(state(accepted(['another clash']))).toMatchObject({ state: 'OPEN' });
    expect(state(accepted([clash!.key]))).toMatchObject({ state: 'ANSWERED', answer: { by: 'Ravi Nair', at, reason: 'I asked the supplier' } });
    expect(state(accepted([clash!.key], { decisionInForce: null }))).toMatchObject({ state: 'OPEN' });
  });
});

const entry = (state: CheckState, name = state as string): Counted => ({ state, name });
const headline = (checks: Counted[], over: { locked?: boolean; clashes?: string[] } = {}) => headlineOf({ checks, locked: false, clashes: [], ...over });
/** The worst open entry of a file, by the fixed order. */
const ORDER = ['PROBLEM', 'NEEDS_OFFICER', 'NOT_FINISHED', 'FAILED'] as const;
const SAID: Record<string, string> = { PROBLEM: 'PROBLEM', NEEDS_OFFICER: 'NEEDS_OFFICER', NOT_FINISHED: 'NOT_COMPLETE', FAILED: 'NOT_COMPLETE' };

describe('the headline', () => {
  it('a serious problem stands above nine good results, and above a clash', () => {
    const nine = Array.from({ length: 9 }, (_, i) => entry('NO_PROBLEM_FOUND', `Good ${i}`));
    expect(headline([...nine, entry('PROBLEM', 'Signatures in the PDF')])).toMatchObject({ state: 'PROBLEM', text: 'A check found a problem: Signatures in the PDF.' });
    expect(headline([...nine, entry('PROBLEM', 'Ledger')], { clashes: ['Why?'] })).toMatchObject({ state: 'PROBLEM', clashes: 1 });
  });

  it('follows the fixed order', () => {
    const all = CHECK_STATES.map((state) => entry(state));
    const less = (...without: CheckState[]) => all.filter(({ state }) => !without.includes(state));
    expect(headline(all, { locked: true, clashes: ['Why?'] }).state).toBe('LOCKED');
    expect(headline(all, { clashes: ['Why?'] }).state).toBe('PROBLEM');
    expect(headline(less('PROBLEM'), { clashes: ['Is it the same?'] })).toMatchObject({ state: 'CLASH', text: 'Checks do not agree: Is it the same?' });
    expect(headline(less('PROBLEM'))).toMatchObject({ state: 'NEEDS_OFFICER' });
    expect(headline(less('PROBLEM', 'NEEDS_OFFICER')).state).toBe('NOT_COMPLETE');
    expect(headline(less('PROBLEM', 'NEEDS_OFFICER', 'NOT_FINISHED')).state).toBe('NOT_COMPLETE');
    expect(headline(less('PROBLEM', 'NEEDS_OFFICER', 'FAILED')).state).toBe('NOT_COMPLETE');
    expect(headline(less('PROBLEM', 'NEEDS_OFFICER', 'NOT_FINISHED', 'FAILED'))).toMatchObject({ state: 'NO_PROBLEM_FOUND', text: 'No problem found in the checks that ran.' });
  });

  it('always names the checks that gave no result', () => {
    expect(headline([entry('NO_PROBLEM_FOUND'), entry('NOT_POSSIBLE', 'Signatures'), entry('FAILED', 'Copies'), entry('NOT_FINISHED', 'Text')]).notRun).toEqual(['Signatures', 'Copies', 'Text']);
    expect(headline([entry('PROBLEM'), entry('NOT_POSSIBLE', 'Signatures')])).toMatchObject({ state: 'PROBLEM', notRun: ['Signatures'] });
    expect(headline([entry('NO_PROBLEM_FOUND')]).notRun).toEqual([]);
  });

  it('a file without any check is not "no problem"', () => {
    for (const checks of [[], [entry('NOT_POSSIBLE')]]) expect(headline(checks)).toMatchObject({ state: 'NO_CHECKS', text: 'No check has given a result for this file.' });
  });

  it('never gets better than the worst open entry, whatever good results are added', () => {
    // Only which states occur can matter, so every set of them is tried and not a sample.
    const sets = Array.from({ length: 2 ** CHECK_STATES.length }, (_, bits) => CHECK_STATES.filter((_state, i) => bits & (1 << i)));
    for (const list of sets) for (const clashes of [0, 1, 3]) for (const locked of [false, true]) for (const good of [1, 9, 50]) {
      const open = { locked, clashes: Array.from({ length: clashes }, () => 'Why?') };
      const [own, added] = [list.map((state) => entry(state)), Array.from({ length: good }, () => entry('NO_PROBLEM_FOUND'))];
      const before = headline(own, open);
      const worst = ORDER.find((state) => list.includes(state));
      const limit = (locked ? 'LOCKED' : worst === 'PROBLEM' ? 'PROBLEM' : clashes ? 'CLASH' : worst ? SAID[worst] : null) as Headline['state'] | null;
      for (const after of [headline([...added, ...own], open), headline([...own, ...added], open)]) {
        expect(after.state).toBe(limit ?? 'NO_PROBLEM_FOUND');
        if (limit) expect(after.text).toBe(before.text);
        expect(after.notRun).toEqual(before.notRun);
      }
    }
  });

  it('uses no word that vouches for a file, and gives no score', () => {
    for (const state of CHECK_STATES) expect(headline([entry(state)], { clashes: ['Why?'] }).text).not.toMatch(/genuine|authentic|verified|\bsafe\b|score|%/i);
  });
});
