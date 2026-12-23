import { describe, expect, it } from 'bun:test';
import read from '../../test/fixtures/finance/read-documents.json';
import { readDocument, type StoredPages } from './document-reader.js';
import { page } from '../../test/fixtures/finance/pages.js';

const stored = (name: keyof typeof read) => read[name] as StoredPages;
const one = (...lines: Array<string | string[]>) => readDocument({ pageCount: 1, pages: [page(1, lines)] });

describe('the invented papers, as the document service read them', () => {
  it('gives every field of the invoice with its place', () => {
    const invoice = readDocument(stored('invoice-r17'));
    expect(invoice).toMatchObject({
      kind: 'INVOICE', issuer: 'Delta Paper Works', issuerTaxId: '27ABCDE1234F1Z5', invoiceId: 'R17', revision: '2', invoiceDate: '2026-12-01',
      total: 8500000n, currency: 'INR', taxScope: 'INCLUSIVE', rounding: 'EXACT', unknown: {},
      pages: { count: 2, withoutText: [], uncertain: [], missing: [] },
    });
    const total = invoice.seen.find((value) => value.field === 'total')!;
    expect(total).toMatchObject({ raw: 'INR 85,000.00', value: '85000.00', unit: 'INR', place: { kind: 'page', page: 2, pageWidth: 595.28, units: 'pt' } });
    const [left, top, right, bottom] = (total.place as { rect: number[] }).rect as [number, number, number, number];
    expect(left).toBe(430);
    expect(right).toBeGreaterThan(left + 50);
    expect(bottom).toBeGreaterThan(top);
  });

  it('gives the total of the reply, and none for a reply that names only the reference', () => {
    expect(readDocument(stored('supplier-reply-r17'))).toMatchObject({ kind: 'SUPPLIER_CONFIRMATION', revision: '2', total: 2500000n, taxScope: 'INCLUSIVE' });
    expect(readDocument(stored('supplier-reply-r17-reference-only'))).toMatchObject({
      kind: 'SUPPLIER_CONFIRMATION', invoiceId: 'R17', total: null, unknown: { total: 'NOT_FOUND', taxScope: 'NOT_FOUND' },
    });
  });

  it('reads a payment as a payment', () => {
    expect(readDocument(stored('payment-r17'))).toMatchObject({ kind: 'PAYMENT', invoiceId: 'R17', total: 2500000n, currency: 'INR', unknown: { revision: 'NOT_FOUND' } });
  });

  it('reads another layout and another way of writing the sums', () => {
    expect(readDocument(stored('invoice-kt-204'))).toMatchObject({
      kind: 'INVOICE', issuer: 'Kaveri Tools & Spares', invoiceId: 'KT/204-26', revision: '0', invoiceDate: '2026-11-14', total: 12390000n, taxScope: 'INCLUSIVE',
    });
    expect(readDocument(stored('supplier-reply-kt-204'))).toMatchObject({
      kind: 'SUPPLIER_CONFIRMATION', issuer: 'KAVERI TOOLS & SPARES', invoiceId: 'KT/204-26', revision: '0', total: 12390000n, taxScope: 'INCLUSIVE',
    });
  });
});

describe('a value is unknown', () => {
  it('when the paper gives two different ones', () => {
    expect(one('Tax invoice', 'Total: INR 85,000', 'Grand total: INR 58,000')).toMatchObject({ total: null, unknown: { total: 'CONFLICTING' } });
    expect(one('Tax invoice', 'Invoice No: R17', 'Invoice No: R18')).toMatchObject({ invoiceId: null, unknown: { invoiceId: 'CONFLICTING' } });
    expect(one('Tax invoice', 'Payment advice')).toMatchObject({ kind: null, unknown: { kind: 'CONFLICTING' } });
    expect(one('Tax invoice', 'Currency: USD', 'Total: INR 85,000')).toMatchObject({ currency: null, unknown: { currency: 'CONFLICTING' } });
  });

  it('when it is written but cannot be read for certain', () => {
    expect(one('Tax invoice', 'Total: 85.000')).toMatchObject({ total: null, unknown: { total: 'UNREADABLE' } });
    expect(one('Tax invoice', 'Total: INR 85,000 CR')).toMatchObject({ total: null, unknown: { total: 'UNREADABLE' } });
    expect(one('Tax invoice', 'Invoice No: INV 2026 17')).toMatchObject({ invoiceId: null, unknown: { invoiceId: 'UNREADABLE' } });
    expect(one('Tax invoice', 'Revision: to be confirmed')).toMatchObject({ revision: null, unknown: { revision: 'UNREADABLE' } });
  });

  it('when nothing says it: no kind, currency, tax or revision is assumed', () => {
    expect(one('Total: 85,000')).toMatchObject({
      kind: null, total: 8500000n, currency: null, taxScope: null, revision: null, rounding: null,
      unknown: { kind: 'NOT_FOUND', currency: 'NOT_FOUND', taxScope: 'NOT_FOUND', revision: 'NOT_FOUND', rounding: 'NOT_FOUND' },
    });
    expect(one('Proforma invoice').kind).toBeNull();
    expect(readDocument({ pageCount: null, pages: [] })).toMatchObject({ kind: null, seen: [], pages: { count: null } });
  });

  it('and is never taken from a sum with another meaning', () => {
    const read = one('Tax invoice', 'Subtotal: 72,033.90', 'Balance due: 10,000', 'Total items: 3', 'Total in words: Rupees ten', ['Item', 'Total', 'Remarks'], ['Paper', '85,000', 'none']);
    expect(read).toMatchObject({ total: null, unknown: { total: 'NOT_FOUND' } });
  });
});

describe('reading labels', () => {
  it('knows Hindi labels and digits and keeps the original writing', () => {
    const read = one('बीजक', 'विक्रेता: डेल्टा पेपर', 'बीजक संख्या: R17', 'संशोधन: २', 'कुल राशि (कर सहित): ₹ ८५,०००.००');
    expect(read).toMatchObject({ kind: 'INVOICE', issuer: 'डेल्टा पेपर', invoiceId: 'R17', revision: '2', total: 8500000n, currency: 'INR', taxScope: 'INCLUSIVE' });
    expect(read.seen.find((value) => value.field === 'total')).toMatchObject({ raw: '₹ ८५,०००.००', language: 'hi' });
  });

  it('takes the total with tax when the paper gives both', () => {
    expect(one('Tax invoice', 'Total (excluding GST): INR 100.00', 'Total (including GST): INR 118.00')).toMatchObject({ total: 11800n, taxScope: 'INCLUSIVE' });
    expect(one('Tax invoice', 'Total before tax: INR 100.00')).toMatchObject({ total: 10000n, taxScope: 'EXCLUSIVE' });
  });

  it('sees a rounding line for what it is', () => {
    expect(one('Tax invoice', 'Round off: 0.40', 'Total: INR 85,000').rounding).toBe('WHOLE_RUPEE');
    expect(one('Tax invoice', 'Rounding: to the nearest rupee').rounding).toBe('WHOLE_RUPEE');
  });

  it('keeps separators and zeros of a reference', () => {
    expect(one('Tax invoice', 'Invoice No: 0017/a').invoiceId).toBe('0017/A');
    expect(one('Tax invoice', 'Invoice No: R17, Revision 02')).toMatchObject({ invoiceId: 'R17', revision: '2' });
  });
});

describe('pages', () => {
  it('are missing when the paper counts more of them than it has', () => {
    const cut = readDocument({ pageCount: 2, pages: [page(1, ['Tax invoice', 'Page 1 of 3']), page(2, ['Page 3 of 3'])] });
    expect(cut.pages).toEqual({ count: 2, withoutText: [], uncertain: [], missing: [2] });
  });

  it('without text, blank or not readable, are named', () => {
    const scan = readDocument({ pageCount: 3, pages: [page(1, ['Tax invoice']), page(2, [])] });
    expect(scan.pages.withoutText).toEqual([2, 3]);
  });
});
