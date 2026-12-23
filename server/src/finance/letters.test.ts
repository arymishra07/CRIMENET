/** Replies in full sentences. All letters are invented. */
import { describe, expect, it } from 'bun:test';
import { page } from '../../test/fixtures/finance/pages.js';
import { readDocument } from './document-reader.js';

const HEAD = ['Sagar Paints & Polish', 'GSTIN 24AAAPS1234A1Z5', 'Date: 12.12.2026', 'To the Investigating Officer', 'Subject: your letter about our invoice', 'Sir,'];
const letter = (...lines: string[]) => readDocument({ pageCount: 1, pages: [page(1, [...HEAD, ...lines, 'Yours faithfully,'])] });
const FACTS = { kind: 'SUPPLIER_CONFIRMATION', issuer: 'Sagar Paints & Polish', issuerTaxId: '24AAAPS1234A1Z5', invoiceId: 'SPP/118', invoiceDate: '2026-08-03', total: 1652000n, currency: 'INR', taxScope: 'INCLUSIVE' };

describe('a letter that confirms an invoice', () => {
  it('gives what its sentence says, however it is put', () => {
    for (const lines of [
      ['We confirm that our invoice no. SPP/118 dated 3 August 2026 was for Rs. 16,520.00 including GST.'],
      ['We confirm that our invoice no. SPP/118 dated 03.08.2026', 'was raised for a total value of Rs. 16,520.00 inclusive of GST.'],
      ['This is to certify that invoice SPP/118 of 3 August 2026 was issued by us. The total amount of the invoice is INR 16,520 (including GST).'],
      ['We have issued tax invoice number SPP/118 dated 3-Aug-2026 for a sum of Rs 16,520/- (Rupees Sixteen Thousand Five Hundred Twenty only), GST included.'],
      ['We confirm our bill no. SPP/118 dated 03/08/2026 for Rs 14,000 plus GST of Rs 2,520, the total value including GST being Rs 16,520.'],
      ['With reference to your letter no. 45/2026 dated 01/12/2026 we state that our invoice SPP/118 dated 03/08/2026 amounts to Rs 16,520 inclusive of all taxes.'],
      ['We confirm that our invoice SPP/118 dated 03/08/2026 has a total value of Rs 16,520 including GST.', 'We received Rs 10,000 on 5 August 2026. The balance of Rs 6,520 is outstanding.'],
      ['This is to certify that we have issued Tax Invoice No. SPP/118 dated 03/08/2026 to', 'M/s Kalpanik Stores for a total amount of Rs. 16,520.00 (Rupees Sixteen Thousand Five', 'Hundred Twenty Only) inclusive of GST.'],
      ['We hereby confirm that our invoice bearing no. SPP/118, dated 03/08/2026, is genuine.', 'The gross value of the invoice, including GST, is Rs. 16,520.00.'],
      ['You write that our invoice is for Rs 18,520. We confirm that our invoice SPP/118 dated 03/08/2026 was raised for a total of Rs 16,520 including GST.'],
    ]) expect([lines, letter(...lines)]).toMatchObject([lines, FACTS]);
  });

  it('gives the revision it names, and the place of each value', () => {
    const read = letter('We confirm that our invoice no. SPP/118 (revision 2) dated 03.08.2026', 'was raised for a total value of Rs. 16,520.00 inclusive of GST.');
    expect(read).toMatchObject({ ...FACTS, revision: '2' });
    const place = (field: string) => read.seen.find((value) => value.field === field)!.place;
    expect(place('total')).toMatchObject({ page: 1, rect: [expect.any(Number), 200, expect.any(Number), 211] });
    expect(place('invoiceId')).toMatchObject({ page: 1, rect: [expect.any(Number), 180, expect.any(Number), 191] });
  });

  it('in Hindi is read in the same way', () => {
    expect(letter('हम पुष्टि करते हैं कि हमारा बीजक संख्या SPP/118 (संशोधन २) दिनांक ०३/०८/२०२६', 'कुल राशि ₹ १६,५२०.०० (जीएसटी सहित) का है।')).toMatchObject({ ...FACTS, revision: '2' });
  });

  it('does not make the writer the issuer when it does not say whose invoice it is', () => {
    expect(letter('We confirm invoice SPP/118 dated 03/08/2026 for Rs 16,520 including GST.')).toMatchObject({ ...FACTS, issuer: null });
    expect(letter('We confirm that we received invoice SPP/118 dated 03/08/2026 from Delta Paper Works for Rs 16,520 including GST.')).toMatchObject({ kind: null, issuer: null });
    // The one who got the invoice cannot confirm it for the supplier.
    expect(letter('We confirm that your invoice SPP/118 dated 03/08/2026 was for Rs 16,520 including GST.')).toMatchObject({ kind: null, issuer: null, total: null });
    expect(letter('We confirm that we have received the invoice and that the total of the invoice is Rs 16,520.')).toMatchObject({ kind: null, total: null });
  });

  it('keeps a sum in lakh as one that may be rounded', () => {
    expect(letter('We confirm that our invoice SPP/118 dated 03/08/2026 was for Rs 1.25 lakh including GST.')).toMatchObject({ total: 12500000n, coarse: { total: 12500000n, step: 100000n } });
    expect(letter('We confirm that our invoice SPP/118 dated 03/08/2026 was for Rs 16,520 including GST.').coarse).toBeUndefined();
  });
});

describe('a letter gives no total', () => {
  const none = (...lines: string[]) => expect([lines, letter(...lines).total]).toEqual([lines, null]);
  it('when it denies, doubts or only quotes one', () => {
    none('We do not confirm that our invoice SPP/118 dated 03/08/2026 was for Rs 16,520 including GST.');
    none('We confirm that the total value of our invoice SPP/118 is not Rs 16,520 including GST.');
    none('We have no record of an invoice SPP/118 dated 03/08/2026 for Rs 16,520.');
    none('You ask whether our invoice SPP/118 was for Rs 16,520 including GST. We confirm that we issued this invoice.');
    none('We confirm that our invoice SPP/118 dated 03/08/2026 was for about Rs 16,520 including GST.');
    none('We confirm that our invoice SPP/118 should have been for Rs 16,520 including GST.');
    none('हम पुष्टि करते हैं कि हमारा बीजक संख्या SPP/118 कुल राशि ₹ १६,५२०.०० का नहीं है।');
  });

  it('when the sum is another one: a payment, a tax, what is still due', () => {
    none('We confirm that Rs 10,000 was paid against our invoice SPP/118 dated 03/08/2026.');
    none('We confirm that our invoice SPP/118 dated 03/08/2026 has a balance of Rs 6,520.');
    none('We confirm that the GST amount of our invoice SPP/118 is Rs 2,520.');
    none('We confirm that our invoice SPP/118 was paid in full.');
  });

  it('when it names two, or more than one invoice', () => {
    expect(letter('We confirm that our invoice SPP/118 dated 03/08/2026 was for Rs 16,520 including GST. The total value of our invoice SPP/118 is Rs 18,520.')).toMatchObject({ total: null, unknown: { total: 'CONFLICTING' } });
    expect(letter('We confirm that our invoice SPP/118 dated 03/08/2026 was for Rs 16,520 and our invoice SPP/119 dated 04/08/2026 for Rs 9,000, both including GST.'))
      .toMatchObject({ total: null, invoiceId: null, invoiceDate: null, unknown: { total: 'CONFLICTING', invoiceId: 'CONFLICTING', invoiceDate: 'CONFLICTING' } });
  });
});
