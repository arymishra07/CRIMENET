/** What is shown beside a result: values that do not agree, and the next step. */
import { describe, expect, it } from 'bun:test';
import { conflictsOf, nextStepOf } from './finding-help.js';

type Stored = Parameters<typeof nextStepOf>[0];
const run = (replaced = false) => ({ replaced });
const read = (evidenceFileId: string, kind: string, rawValue: string, normalizedValue = rawValue) =>
  ({ evidenceFileId, kind, rawValue, normalizedValue, locator: { kind: 'page', page: 1, rect: null, evidenceFileId, sha256: 'x' } });
const claim = (kind: string, file: string, observations: unknown[], unknown = {}) => ({ kind, scope: { unknown }, unit: 'INR', normalizedValue: null, run: run(), observations: observations.map((o) => ({ ...(o as object), evidenceFileId: file })) });
const invoice = claim('invoice_total', 'invoice', [read('', 'invoice_total', 'Rs. 85,000/-', '85000.00'), read('', 'invoice_number', 'R17'), read('', 'invoice_revision', '2')]);
const reply = claim('supplier_confirmed_total', 'reply', [read('', 'supplier_confirmed_total', 'INR 25,000.00', '25000.00'), read('', 'invoice_number', 'R17'), read('', 'invoice_revision', '3')]);
const finding = (change: object = {}) => ({
  outcome: 'CONTRADICTED', run: run(), sourcesReplaced: false, reviews: [], detail: { reasons: [], compared: [] },
  sources: [{ role: 'CONTRADICTS', claim: reply }, { role: 'SUBJECT', claim: invoice }, { role: 'CONTEXT', claim: claim('source_authority', 'reply', []) }], ...change,
}) as unknown as Stored;
const because = (outcome: string, ...codes: string[]) => nextStepOf(finding({ outcome, detail: { reasons: codes.map((code) => ({ code })) } }));

describe('values that do not agree', () => {
  it('are the two sums of a contradiction, as they are written, with their places', () => {
    expect(conflictsOf(finding())).toEqual([{ what: 'Sum', values: [
      expect.objectContaining({ evidenceFileId: 'invoice', text: 'Rs. 85,000/-', locator: expect.objectContaining({ page: 1 }) }),
      expect.objectContaining({ evidenceFileId: 'reply', text: 'INR 25,000.00' }),
    ] }]);
  });

  it('are the details that differ between the papers, and not the kind of paper', () => {
    const compared = [
      { field: 'invoiceId', invoice: 'R17', source: 'R17', same: true }, { field: 'revision', invoice: '2', source: '3', same: false },
      { field: 'currency', invoice: 'INR', source: null, same: null }, { field: 'kind', invoice: 'INVOICE', source: 'PAYMENT', same: false },
    ];
    const [conflict, ...more] = conflictsOf(finding({ outcome: 'INCONCLUSIVE', detail: { reasons: [], compared } }));
    expect(more).toEqual([]);
    expect([conflict!.what, conflict!.values.map(({ text }) => text)]).toEqual(['Revision', ['2', '3']]);
  });

  it('are the values that one paper gives in two ways', () => {
    const twice = claim('invoice_total', 'invoice', [read('', 'invoice_total', 'INR 85,000', '85000.00'), read('', 'invoice_total', 'INR 58,000', '58000.00'), read('', 'invoice_total', '85000', '85000.00')], { total: 'CONFLICTING', revision: 'NOT_FOUND' });
    const [conflict, ...more] = conflictsOf(finding({ outcome: 'INCONCLUSIVE', sources: [{ role: 'SUBJECT', claim: twice }] }));
    expect(more).toEqual([]);
    expect(conflict!.what).toContain('in the same file');
    expect(conflict!.values).toHaveLength(2);
  });

  it('show what an officer put in the place of a read sum', () => {
    const corrections = [{ evidenceFileId: 'invoice', field: 'total', typed: 'Rs. 86,000', locator: { page: 1 } }];
    expect(conflictsOf(finding({ corrections }))[0]!.values.map(({ text }) => text)).toEqual(['Rs. 86,000, as an officer corrected it', 'INR 25,000.00']);
  });

  it('are none when a payment is smaller than the invoice', () => expect(conflictsOf(finding({ outcome: 'INCONCLUSIVE' }))).toEqual([]));

  it('name the sum of the entries of a statement as added up', () => {
    const closing = claim('closing_balance', 's', [read('', 'closing_balance', '900.00')]);
    const entries = { ...claim('opening_balance_and_entries', 's', [read('', 'statement_entries', 'rows 7 to 10', '-100.00')]), normalizedValue: '800.00' };
    const [conflict] = conflictsOf(finding({ sources: [{ role: 'SUBJECT', claim: closing }, { role: 'CONTRADICTS', claim: entries }] }));
    expect(conflict!.values.map(({ text }) => text)).toEqual(['900.00', 'INR 800.00, added up']);
  });
});

describe('next step', () => {
  it('names what is missing', () => {
    expect(because('UNVERIFIED', 'AUTHORITY_NOT_RECORDED')).toContain('who sent the reply');
    expect(because('UNVERIFIED', 'AUTHORITY_NOT_CONFIRMED')).toContain('Do not rely on this reply');
    expect(because('INCONCLUSIVE', 'OTHER_MEANING')).toContain('confirm the total');
    expect(because('INCONCLUSIVE', 'REVISION_UNKNOWN', 'PAGES_MISSING')).toContain('complete copy');
    expect(because('INCONCLUSIVE', 'REVISION_UNKNOWN', 'AUTHORITY_NOT_RECORDED')).toContain('missing details');
    expect(because('INCONCLUSIVE', 'ROUNDING_NOT_STATED')).toContain('rounded');
    expect(because('INCONCLUSIVE', 'PERIOD_GAP')).toContain('whole period');
  });

  it('is a decision of a person where the rule has an answer, and blames nobody', () => {
    for (const outcome of ['SUPPORTED', 'CONTRADICTED']) expect(because(outcome)).toContain('accept or dismiss');
    for (const outcome of ['SUPPORTED', 'CONTRADICTED', 'INCONCLUSIVE', 'UNVERIFIED', 'NOT_APPLICABLE']) {
      expect(because(outcome)).not.toMatch(/guilt|fraud|fake|forge|authentic|genuine|%/i);
    }
  });

  it('sends what waits to a second officer, and never calls that decided', () => {
    for (const waits of [
      { correctionState: 'WAITING', reviews: [{ decision: 'ACCEPTED', secondOfficer: 'WAITING' }] },
      { reviews: [{ decision: 'DISMISSED', secondOfficer: 'WAITING' }] },
      { contests: [{ secondOfficer: 'WAITING' }], reviews: [{ decision: 'ACCEPTED', secondOfficer: 'NOT_NEEDED' }] },
    ]) expect(nextStepOf(finding(waits))).toContain('second officer');
    expect(nextStepOf(finding({ correctionState: 'REFUSED' }))).toContain('result as read');
    expect(nextStepOf(finding({ reviews: [{ decision: 'DISMISSED', secondOfficer: 'REFUSED' }] }))).toContain('accept or dismiss');
  });

  it('is another one once an officer decided, or something changed', () => {
    const review = (decision: string) => finding({ reviews: [{ decision: 'ACCEPTED' }, { decision }] });
    expect(nextStepOf(review('DISMISSED'))).toContain('has decided');
    expect(nextStepOf(review('NEEDS_MORE'))).toContain('accept or dismiss');
    expect(nextStepOf(finding({ sourcesReplaced: true, reviews: [{ decision: 'ACCEPTED' }] }))).toContain('Compare again');
    expect(nextStepOf(finding({ run: run(true), sourcesReplaced: true }))).toContain('newer comparison');
  });
});
