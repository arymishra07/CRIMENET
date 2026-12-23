import { describe, expect, it } from 'bun:test';
import read from '../../test/fixtures/finance/read-documents.json';
import { readDocument, type DocumentReading, type StoredPages } from './document-reader.js';
import { compareInvoiceTotal, type AuthorityState } from './invoice-total.rule.js';

const paper = (name: keyof typeof read) => readDocument(read[name] as StoredPages);
const invoice = paper('invoice-r17');
const reply = paper('supplier-reply-r17');
const compare = (a: DocumentReading, b: DocumentReading, authority: AuthorityState | null = 'AUTHENTICATED', rounding?: 'EXACT' | 'WHOLE_RUPEE') =>
  compareInvoiceTotal({ invoice: a, source: b, authority, rounding });
const codes = (result: ReturnType<typeof compare>) => result.reasons.map((reason) => (reason.document ? `${reason.document}:${reason.code}` : reason.code));
/** One field made unknown, as the reader does it. */
const without = (paper: DocumentReading, field: 'invoiceId' | 'revision' | 'issuer' | 'currency' | 'taxScope' | 'total' | 'rounding' | 'kind') =>
  ({ ...paper, [field]: null, unknown: { ...paper.unknown, [field]: 'NOT_FOUND' as const } });

describe('invoice R17, revision 2', () => {
  it('is contradicted by the authenticated reply of the supplier, with the whole calculation', () => {
    const result = compare(invoice, reply);
    expect(result).toMatchObject({
      outcome: 'CONTRADICTED', reasons: [], rounding: 'EXACT',
      arithmetic: { operation: 'INR 85,000.00 - INR 25,000.00 = INR 60,000.00', difference: { minor: '6000000', currency: 'INR', text: 'INR 60,000.00' } },
    });
    expect(result.arithmetic!.amounts.map((amount) => amount.text)).toEqual(['INR 85,000.00', 'INR 25,000.00']);
    expect(result.compared).toContainEqual({ field: 'revision', invoice: '2', source: '2', same: true });
  });

  it('is supported when the reply gives the same total', () => {
    const result = compare(invoice, { ...reply, total: 8500000n });
    expect(result).toMatchObject({ outcome: 'SUPPORTED', arithmetic: { difference: { minor: '0' } } });
  });

  it('is not decided by a payment, which shows only what was paid', () => {
    for (const total of [2500000n, 8500000n]) {
      const result = compare(invoice, { ...paper('payment-r17'), total });
      expect(result.outcome).toBe('INCONCLUSIVE');
      expect(codes(result)).toEqual(['OTHER_MEANING']);
    }
    expect(compare(invoice, paper('payment-r17')).arithmetic!.operation).toBe('INR 85,000.00 - INR 25,000.00 = INR 60,000.00');
  });
});

describe('another supplier and layout', () => {
  it('is supported once both state how the sum was rounded', () => {
    const [a, b] = [paper('invoice-kt-204'), paper('supplier-reply-kt-204')];
    expect(codes(compare(a, b))).toEqual(['ROUNDING_NOT_STATED']);
    expect(compare(a, b, 'AUTHENTICATED', 'EXACT')).toMatchObject({ outcome: 'SUPPORTED', reasons: [] });
  });
});

describe('a total in lakh or crore', () => {
  /** "INR 1.25 lakh": what comes below a thousand rupees may have been left out. */
  const inLakh = { ...reply, total: 12500000n, coarse: { total: 12500000n, step: 100000n } };
  const against = (total: bigint) => compare({ ...invoice, total }, inLakh);

  it('decides nothing about a difference that is smaller than its last place', () => {
    for (const total of [12500000n, 12546000n, 12400001n]) expect([codes(against(total)), against(total).outcome]).toEqual([['source:ROUNDING_COARSE'], 'INCONCLUSIVE']);
    expect(against(12546000n).arithmetic!.operation).toBe('INR 1,25,460.00 - INR 1,25,000.00 = INR 460.00');
  });
  it('does not hide a larger one', () => {
    expect(against(12600000n)).toMatchObject({ outcome: 'CONTRADICTED', reasons: [] });
    expect(against(8500000n)).toMatchObject({ outcome: 'CONTRADICTED', reasons: [] });
  });
  it('counts as exact once another total has taken its place', () => {
    expect(compare({ ...invoice, total: 12546000n }, { ...inLakh, total: 12546000n })).toMatchObject({ outcome: 'SUPPORTED', reasons: [] });
  });
});

describe('without a contradiction, each condition by itself', () => {
  const cases: Array<[string, DocumentReading, DocumentReading, string]> = [
    ['a reply that names only the reference', invoice, { ...reply, total: null, unknown: { total: 'NOT_FOUND' } }, 'source:TOTAL_UNKNOWN'],
    ['an invoice without a readable total', without(invoice, 'total'), reply, 'invoice:TOTAL_UNKNOWN'],
    ['pages that the paper counts and the file lacks', { ...invoice, pages: { ...invoice.pages, missing: [2] } }, reply, 'invoice:PAGES_MISSING'],
    ['pages of the reply that are missing', invoice, { ...reply, pages: { ...reply.pages, missing: [2] } }, 'source:PAGES_MISSING'],
    ['a page without readable text', { ...invoice, pages: { ...invoice.pages, withoutText: [1] } }, reply, 'invoice:PAGES_WITHOUT_TEXT'],
    ['a page read from its picture, or one that shows something else than its text', { ...invoice, pages: { ...invoice.pages, uncertain: [2] } }, reply, 'invoice:PAGES_NOT_CERTAIN'],
    ['such a page in the reply', invoice, { ...reply, pages: { ...reply.pages, uncertain: [1] } }, 'source:PAGES_NOT_CERTAIN'],
    ['a number of pages that is not known', invoice, { ...reply, pages: { ...reply.pages, count: null } }, 'source:PAGE_COUNT_UNKNOWN'],
    ['another currency', invoice, { ...reply, currency: 'USD' }, 'CURRENCY_DIFFERENT'],
    ['an unknown currency', invoice, without(reply, 'currency'), 'source:CURRENCY_UNKNOWN'],
    ['an unknown revision of the invoice', without(invoice, 'revision'), reply, 'invoice:REVISION_UNKNOWN'],
    ['an unknown revision in the reply', invoice, without(reply, 'revision'), 'source:REVISION_UNKNOWN'],
    ['another revision', invoice, { ...reply, revision: '1' }, 'REVISION_DIFFERENT'],
    ['another invoice', invoice, { ...reply, invoiceId: 'R18' }, 'INVOICE_NUMBER_DIFFERENT'],
    ['an unknown invoice number', invoice, without(reply, 'invoiceId'), 'source:INVOICE_NUMBER_UNKNOWN'],
    ['another tax number of the issuer', invoice, { ...reply, issuerTaxId: '27ZZZZZ1234F1Z5' }, 'ISSUER_DIFFERENT'],
    ['another date of the invoice', invoice, { ...reply, invoiceDate: '2026-11-30' }, 'INVOICE_DATE_DIFFERENT'],
    ['another tax scope', invoice, { ...reply, taxScope: 'EXCLUSIVE' }, 'TAX_SCOPE_DIFFERENT'],
    ['an unknown tax scope', invoice, without(reply, 'taxScope'), 'source:TAX_SCOPE_UNKNOWN'],
    ['another rounding rule', invoice, { ...reply, rounding: 'WHOLE_RUPEE' }, 'ROUNDING_DIFFERENT'],
    ['no rounding rule', without(invoice, 'rounding'), without(reply, 'rounding'), 'ROUNDING_NOT_STATED'],
    ['a paper of an unknown kind', invoice, without(reply, 'kind'), 'source:KIND_UNKNOWN'],
    ['a second invoice instead of a reply', invoice, { ...reply, kind: 'INVOICE' }, 'OTHER_MEANING'],
  ];
  for (const [name, a, b, code] of cases) {
    it(name, () => {
      const result = compare(a, b);
      expect(codes(result)).toEqual([code]);
      expect(result.outcome).toBe('INCONCLUSIVE');
      expect(result.reasons[0]!.text.length).toBeGreaterThan(20);
    });
  }

  it('an issuer named differently, when no tax number settles it', () => {
    const [a, b] = [without(invoice, 'issuer'), reply].map((paper) => ({ ...paper, issuerTaxId: null })) as [DocumentReading, DocumentReading];
    expect(codes(compare(a, b))).toEqual(['invoice:ISSUER_UNKNOWN']);
    expect(codes(compare({ ...a, issuer: 'Delta Papers' }, b))).toEqual(['ISSUER_DIFFERENT']);
    expect(compare({ ...a, issuer: 'DELTA PAPER-WORKS' }, b).outcome).toBe('CONTRADICTED');
  });

  it('a reply whose authority is not recorded, not available or not confirmed is unverified', () => {
    expect([null, 'UNAVAILABLE', 'NOT_CONFIRMED'].map((state) => {
      const result = compare(invoice, reply, state as AuthorityState | null);
      return [result.outcome, ...codes(result)];
    })).toEqual([['UNVERIFIED', 'AUTHORITY_NOT_RECORDED'], ['UNVERIFIED', 'AUTHORITY_UNAVAILABLE'], ['UNVERIFIED', 'AUTHORITY_NOT_CONFIRMED']]);
    // The same total from it supports nothing either.
    expect(compare(invoice, { ...reply, total: 8500000n }, null).outcome).toBe('UNVERIFIED');
  });

  it('a paper that is no invoice has no invoice total to check', () => {
    expect(compare(paper('payment-r17'), reply)).toMatchObject({ outcome: 'NOT_APPLICABLE', arithmetic: null });
  });

  it('sums in two currencies are never taken from each other', () => {
    expect(compare(invoice, { ...reply, currency: 'USD' }).arithmetic).toBeNull();
  });
});

describe('the rounding rule', () => {
  const whole = (paper: DocumentReading, total: bigint) => ({ ...paper, rounding: 'WHOLE_RUPEE' as const, total });

  it('makes sums equal that differ only by it, and says so', () => {
    const result = compare(whole(invoice, 8500000n), whole(reply, 8499960n));
    expect(result.outcome).toBe('SUPPORTED');
    expect(result.arithmetic).toMatchObject({
      operation: 'INR 85,000.00 - INR 85,000.00 = INR 0.00', amounts: [{ text: 'INR 85,000.00' }, { text: 'INR 84,999.60', rounded: 'INR 85,000.00' }],
    });
    expect(compare({ ...invoice }, { ...reply, total: 8499960n })).toMatchObject({ outcome: 'CONTRADICTED', arithmetic: { difference: { text: 'INR 0.40' } } });
  });

  it('chosen by the officer cannot overrule what a paper states', () => {
    expect(codes(compare(invoice, reply, 'AUTHENTICATED', 'WHOLE_RUPEE'))).toEqual(['ROUNDING_DIFFERENT']);
  });
});

it('no wording speaks of guilt, fraud or a score', () => {
  const texts = JSON.stringify([compare(invoice, reply), compare(invoice, paper('payment-r17')), compare(invoice, paper('supplier-reply-r17-reference-only'), null)],
    (_, value) => (typeof value === 'bigint' ? String(value) : value));
  expect(texts).not.toMatch(/fraud|guilt|fake|forg|suspect|score|confidence|cheat/i);
});
