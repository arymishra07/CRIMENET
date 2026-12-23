/** Papers in layouts the first reader was not built with. All are invented; what is not certain has to stay unknown. */
import { describe, expect, it } from 'bun:test';
import { placedPage } from '../../test/fixtures/finance/pages.js';
import { dayIn } from './day.js';
import { readDocument } from './document-reader.js';

type Lines = Parameters<typeof placedPage>[1];
const one = (...lines: Lines) => readDocument({ pageCount: 1, pages: [placedPage(1, lines)] });
/** The same paper with the lines that hold `from` changed; null takes them out. */
const changed = (lines: Lines, from: string, to: Lines[number] | null): Lines =>
  lines.flatMap((line) => (JSON.stringify(line).includes(JSON.stringify(from).slice(1, -1)) ? (to === null ? [] : [to]) : [line]));

const BILL: Lines = [
  [[240, 'Tax Invoice']],
  [[50, 'Sagar Paints & Polish'], [330, 'Invoice No.'], [450, 'Dated']],
  [[50, '7, Lake Road, Kalpanik Nagar'], [330, 'SPP/118'], [450, '3-Aug-26']],
  [[50, 'GSTIN/UIN: 24AAAPS1234A1Z5'], [330, 'Delivery Note'], [450, 'Mode/Terms of Payment']],
  [[330, 'DN-44'], [450, '15 Days']],
  [[50, 'Consignee (Ship to)'], [330, "Buyer's Order No."], [450, 'Dated']],
  [[50, 'Kalpanik Stores'], [330, 'PO-9'], [450, '28-Jul-26']],
  [[50, 'GSTIN/UIN: 24BBBPB9876B1Z3']],
  [[50, 'Sl'], [80, 'Description of Goods'], [300, 'Quantity'], [380, 'Rate'], [470, 'Amount']],
  [[50, '1'], [80, 'Enamel paint 4 L'], [300, '12 pcs'], [380, '1,000.00'], [470, '12,000.00']],
  [[50, '2'], [80, 'Thinner'], [300, '8 pcs'], [380, '250.00'], [470, '2,000.00']],
  [[200, 'CGST 9%'], [470, '1,260.00']],
  [[200, 'SGST 9%'], [470, '1,260.00']],
  [[80, 'Total'], [300, '20 pcs'], [450, 'Rs. 16,520.00']],
  [[50, 'Amount Chargeable (in words)'], [510, 'E. & O.E']],
  'INR Sixteen Thousand Five Hundred Twenty Only',
  [[380, 'for Sagar Paints & Polish']],
  [[380, 'Authorised Signatory']],
];

describe('a bill as accounting programs print it', () => {
  it('has its values under the labels, its seller at the top and its total in the last row', () => {
    const read = one(...BILL);
    expect(read).toMatchObject({
      kind: 'INVOICE', issuer: 'Sagar Paints & Polish', issuerTaxId: '24AAAPS1234A1Z5', invoiceId: 'SPP/118', revision: null, invoiceDate: '2026-08-03',
      total: 1652000n, currency: 'INR', taxScope: 'INCLUSIVE', rounding: null, unknown: { revision: 'NOT_FOUND', rounding: 'NOT_FOUND' },
    });
    expect(read.seen.find(({ field }) => field === 'invoiceId')).toMatchObject({ raw: 'SPP/118', place: { page: 1, rect: [330, 100, 365, 110] } });
    expect(read.seen.filter(({ field }) => field === 'total')).toMatchObject([{ raw: 'Rs. 16,520.00', value: '16520.00' }]);
  });

  it('gives no total when the sum in words is another one', () => {
    expect(one(...changed(BILL, 'Sixteen Thousand', 'INR Sixty One Thousand Five Hundred Twenty Only'))).toMatchObject({ total: null, unknown: { total: 'CONFLICTING' } });
    // Words that cannot be read as a number say nothing.
    expect(one(...changed(BILL, 'Sixteen Thousand', 'INR Sixten Thousand Five Hundred Twenty Only')).total).toBe(1652000n);
  });

  it('says nothing about tax when the sums do not add up', () => {
    expect(one(...changed(BILL, 'SGST', [[200, 'SGST 9%'], [470, '1,250.00']]))).toMatchObject({ total: 1652000n, taxScope: null });
  });

  it('gives no seller when it is not certain who that is', () => {
    expect(one(...changed(BILL, 'for Sagar', [[380, 'for Sagar Traders']]))).toMatchObject({ issuer: null, unknown: { issuer: 'CONFLICTING' } });
    // The only tax number is that of the buyer, and the name at the top could be anybody's.
    const unnumbered = changed(BILL, '24AAAPS', [[330, 'Delivery Note'], [450, 'Mode/Terms of Payment']]);
    const bare = changed(changed(unnumbered, 'for Sagar', null), 'Authorised', null);
    expect(one(...bare)).toMatchObject({ issuer: null, issuerTaxId: null, unknown: { issuer: 'NOT_FOUND', issuerTaxId: 'NOT_FOUND' }, invoiceId: 'SPP/118' });
    // Signed "for" the name at the top.
    expect(one(...unnumbered)).toMatchObject({ issuer: 'Sagar Paints & Polish', issuerTaxId: null });
  });

  it('gives no number or date from a list, or from another document it names', () => {
    const list = one('Statement of account', [[50, 'Date'], [150, 'Invoice No.'], [300, 'Amount']], [[50, '01/08/2026'], [150, 'A-1'], [300, '500.00']], [[50, '02/08/2026'], [150, 'A-2'], [300, '700.00']]);
    expect(list).toMatchObject({ kind: null, invoiceId: null, invoiceDate: null, total: null });
    const items = one('Tax Invoice', [[50, 'Date'], [150, 'Particulars'], [450, 'Amount']], [[50, '01/08/2026'], [150, 'Room rent'], [450, '500.00']], 'Invoice total: INR 500.00');
    expect(items).toMatchObject({ invoiceDate: null, total: 50000n });
    expect(one('Tax Invoice', [[50, 'Order No.'], [200, 'Date']], [[50, 'PO-9'], [200, '28/07/2026']], 'Due date: 30/08/2026', 'Challan No: 55', 'Challan date: 01/08/2026')).toMatchObject({ invoiceId: null, invoiceDate: null });
  });
});

describe('sums with different meanings', () => {
  const HEAD: Lines = ['Tax Invoice', 'Sub total: Rs. 1,000.00', 'CGST @ 9%: Rs. 90.00', 'SGST @ 9%: Rs. 90.00'];
  const total = (...lines: Lines) => {
    const read = one(...lines);
    return [read.total, read.taxScope, read.unknown.total];
  };

  it('stay apart: a part payment or an old balance does not change the total', () => {
    expect(total(...HEAD, 'Grand total: Rs. 1,180.00', 'Less advance: Rs. 500.00', 'Balance due: Rs. 680.00')).toEqual([118000n, 'INCLUSIVE', undefined]);
    expect(total(...HEAD, 'Total: Rs. 1,180.00', 'Previous balance: Rs. 2,000.00', 'Total payable: Rs. 3,180.00')).toEqual([118000n, 'INCLUSIVE', undefined]);
    expect(total(...HEAD, 'Freight: Rs. 20.00', 'Discount: Rs. 100.00', 'Total amount: Rs. 1,100.00')).toEqual([110000n, 'INCLUSIVE', undefined]);
    expect(total(...HEAD, 'Round off: Rs. 0.40', 'Total: Rs. 1,180.40')).toEqual([118040n, 'INCLUSIVE', undefined]);
  });

  it('give a total only when one of them is it', () => {
    // What is due counts as the total only when the sums of the bill lead to it and nothing was paid before.
    expect(total(...HEAD, 'Amount due (inclusive of GST): Rs. 1,180.00')).toEqual([118000n, 'INCLUSIVE', undefined]);
    expect(total(...HEAD, 'Net payable: Rs. 1,180.00')).toEqual([118000n, 'INCLUSIVE', undefined]);
    expect(total('Tax Invoice', 'Amount due (inclusive of GST): Rs. 1,180.00')).toEqual([null, null, 'NOT_FOUND']);
    expect(total(...HEAD, 'Advance paid: Rs. 500.00', 'Amount due (inclusive of GST): Rs. 680.00')).toEqual([null, null, 'NOT_FOUND']);
    expect(total(...HEAD, 'Arrears: Rs. 2,000.00', 'Total payable: Rs. 3,180.00')).toEqual([null, null, 'NOT_FOUND']);
    expect(total(...HEAD)).toEqual([null, null, 'NOT_FOUND']);
  });

  it('are told apart when the paper calls the sum before tax a total too', () => {
    const plain: Lines = ['Tax Invoice', 'Total: Rs. 1,000.00', 'GST 18%: Rs. 180.00'];
    expect(total(...plain, 'Grand total: Rs. 1,180.00')).toEqual([118000n, 'INCLUSIVE', undefined]);
    expect(total(...plain, 'Grand total: Rs. 1,190.00')).toEqual([null, null, 'CONFLICTING']);
    expect(total(...plain)).toEqual([null, null, 'UNREADABLE']); // tax follows it, so it is not the last word
  });

  it('are not final when a discount, a charge or something unknown changes them further down', () => {
    expect(total('Tax Invoice', 'Total: Rs. 100.00', 'Disc 10%: Rs. 10.00', 'Net Amt: Rs. 90.00')).toEqual([9000n, null, undefined]);
    expect(total('Tax Invoice', 'Total: Rs. 100.00', 'Discount: Rs. 10.00', 'Freight: Rs. 5.00', 'Grand total: Rs. 95.00')).toEqual([9500n, null, undefined]);
    expect(total(...HEAD, 'Total: Rs. 1,180.00', 'Less special discount: Rs. 80.00', 'Net payable: Rs. 1,100.00')).toEqual([110000n, 'INCLUSIVE', undefined]);
    expect(total('Tax Invoice', 'Total: Rs. 1,180.40', 'Round off: Rs. -0.40', 'Net payable: Rs. 1,180.00')).toEqual([118000n, null, undefined]);
    // Nothing below it says what the bill comes to, or something says it otherwise.
    expect(total('Tax Invoice', 'Total: Rs. 100.00', 'Freight: Rs. 20.00')).toEqual([null, null, 'UNREADABLE']);
    expect(total('Tax Invoice', 'Total: Rs. 100.00', 'Adjustment: Rs. -20.00', 'Amount to pay: Rs. 80.00')).toEqual([null, null, 'UNREADABLE']);
    // Tax that the buyer keeps back is a payment, and a balance of nothing says that all is paid.
    expect(total(...HEAD, 'Total: Rs. 1,180.00', 'Less TDS: Rs. 20.00', 'Net payable: Rs. 1,160.00')).toEqual([118000n, 'INCLUSIVE', undefined]);
    expect(total(...HEAD, 'Total: Rs. 1,180.00', 'Balance: Rs. 0.00')).toEqual([118000n, 'INCLUSIVE', undefined]);
  });

  it('take tax with the payable total of a plain bill', () => {
    expect(total('Tax Invoice', 'Total payable including GST: INR 85,000.00')).toEqual([8500000n, 'INCLUSIVE', undefined]);
    expect(total('Tax Invoice', [[50, 'Total payable including GST'], [400, 'INR 85,000.00']])).toEqual([8500000n, 'INCLUSIVE', undefined]);
    expect(total('Tax Invoice', 'Invoice value (incl. 18% GST): INR 85,000.00')).toEqual([8500000n, 'INCLUSIVE', undefined]);
    expect(total('Tax Invoice', 'Total amount inclusive of all taxes: INR 85,000.00')).toEqual([8500000n, 'INCLUSIVE', undefined]);
    expect(total('Tax Invoice', 'Total: INR 85,000.00 (incl. of GST)')).toEqual([8500000n, 'INCLUSIVE', undefined]);
    expect(total('Tax Invoice', 'Total amount before tax: INR 1,000.00', 'Add: CGST: INR 90.00', 'Add: SGST: INR 90.00', 'Total amount after tax: INR 1,180.00')).toEqual([118000n, 'INCLUSIVE', undefined]);
    expect(total('Tax Invoice', 'Total: INR 1,000.00 plus GST')).toEqual([100000n, 'EXCLUSIVE', undefined]);
  });

  it('stand under their headings in one row', () => {
    const headings: Lines[number] = [[50, 'Taxable Value'], [150, 'IGST'], [250, 'Other Charges'], [350, 'Total Invoice Value (Rs)']];
    const row: Lines[number] = [[60, '1,000.00'], [150, '180.00'], [260, '20.00'], [390, '1,200.00']];
    expect(one('Tax Invoice', headings, row)).toMatchObject({ total: 120000n, taxScope: 'INCLUSIVE', currency: 'INR' });
    // Beside the number and the date of the bill.
    expect(one('Tax Invoice', [[50, 'Invoice No.'], [150, 'Invoice Date'], [350, 'Invoice Value']], [[50, 'R17'], [150, '03/08/2026'], [350, 'Rs 1,200.00']])).toMatchObject({ invoiceId: 'R17', invoiceDate: '2026-08-03', total: 120000n });
    // Two rows are a list of bills, not one.
    expect(one('Tax Invoice', headings, row, row)).toMatchObject({ total: null });
  });

  it('are taken from the right column of the last row', () => {
    const table = (last: Lines[number]) => one('Tax Invoice', [[50, 'Item'], [200, 'Qty'], [270, 'Taxable'], [350, 'GST'], [450, 'Total']], [[50, 'Paper'], [200, '4'], [270, '1,000.00'], [350, '180.00'], [450, '1,180.00']], last);
    expect(table([[50, 'Total'], [200, '4'], [270, '1,000.00'], [350, '180.00'], [450, '1,180.00']])).toMatchObject({ total: 118000n, taxScope: 'INCLUSIVE' });
    // Without headings nobody knows which of them is the total.
    expect(one('Tax Invoice', [[50, 'Total'], [200, '4'], [270, '1,000.00'], [450, '1,180.00']])).toMatchObject({ total: null, unknown: { total: 'UNREADABLE' } });
    // A sum and a number beside it are never read as one.
    expect(one('Tax Invoice', [[50, 'Total'], [100, '45'], [118, '500.00']]).total).not.toBe(4550000n);
    expect(one('Tax Invoice', [[50, 'Total Rs.'], [300, '1,180.00']])).toMatchObject({ total: 118000n, currency: 'INR' });
  });

  it('are not taken a second time from the table of taxes below the bill', () => {
    const taxes: Lines = [[[50, 'HSN/SAC'], [150, 'Taxable Value'], [270, 'CGST'], [350, 'SGST/UTGST'], [450, 'Total Tax Amount']], [[270, 'Rate'], [310, 'Amount'], [350, 'Rate'], [390, 'Amount']],
      [[50, '3208'], [150, '14,000.00'], [270, '9%'], [310, '1,260.00'], [350, '9%'], [390, '1,260.00'], [450, '2,520.00']], [[90, 'Total'], [150, '14,000.00'], [310, '1,260.00'], [390, '1,260.00'], [450, '2,520.00']], 'Tax Amount (in words) : INR Two Thousand Five Hundred Twenty Only'];
    expect(one(...BILL.slice(0, 16), ...taxes, ...BILL.slice(16))).toMatchObject({ total: 1652000n, taxScope: 'INCLUSIVE', issuer: 'Sagar Paints & Polish' });
  });

  it('have the currency of the paper when they name none themselves', () => {
    expect(one('Tax Invoice', [[50, 'Item'], [450, 'Amount (INR)']], [[50, 'Paper'], [450, '500.00']], [[50, 'Total'], [450, '500.00']])).toMatchObject({ total: 50000n, currency: 'INR' });
    expect(one('Tax Invoice', 'All amounts in USD', 'Total: 500.00').currency).toBe('USD');
    expect(one('Tax Invoice', 'Sub total: USD 400.00', 'Sales tax: Rs. 100.00', 'Total: 500.00').currency).toBeNull();
  });
});

describe('who issued it', () => {
  it('is the party called seller, with the name or the tax number first', () => {
    const paper = one('TAX INVOICE', [[50, 'Seller details'], [330, 'Buyer details']], [[50, 'GSTIN : 24AAAPS1234A1Z5'], [330, 'GSTIN : 24BBBPB9876B1Z3']], [[50, 'Sagar Paints & Polish'], [330, 'Kalpanik Stores']]);
    expect(paper).toMatchObject({ issuer: 'Sagar Paints & Polish', issuerTaxId: '24AAAPS1234A1Z5' });
    const mirrored = one('TAX INVOICE', [[50, 'Billed to'], [330, 'From']], [[50, 'Kalpanik Stores'], [330, 'Sagar Paints & Polish']], [[50, 'GST No. 24BBBPB9876B1Z3'], [330, 'GST No. 24AAAPS1234A1Z5']]);
    expect(mirrored).toMatchObject({ issuer: 'Sagar Paints & Polish', issuerTaxId: '24AAAPS1234A1Z5' });
  });

  it('is never the buyer', () => {
    for (const beside of ['Customer: Kalpanik Stores', 'M/s Kalpanik Stores', 'Bill to: Kalpanik Stores']) {
      expect(one('Sagar Paints', 'Tax Invoice', [[50, beside], [300, 'GSTIN: 24BBBPB9876B1Z3']])).toMatchObject({ issuer: null, issuerTaxId: null });
      expect(one('Sagar Paints', 'Tax Invoice', [[50, beside], [300, 'Supplier GSTIN: 24AAAPS1234A1Z5']])).toMatchObject({ issuerTaxId: '24AAAPS1234A1Z5' });
    }
    expect(one('TAX INVOICE', 'Bill to: Kalpanik Stores', 'GSTIN: 24BBBPB9876B1Z3', 'Invoice No: R17')).toMatchObject({ issuer: null, issuerTaxId: null, invoiceId: 'R17' });
    expect(one('TAX INVOICE', [[50, 'Customer'], [330, 'Invoice No: R17']], [[50, 'Kalpanik Stores']], [[50, 'GSTIN'], [150, '24BBBPB9876B1Z3']])).toMatchObject({ issuer: null, issuerTaxId: null });
    expect(one('TAX INVOICE', [[50, 'Sold By :'], [320, 'Billing Address :']], [[50, 'Sagar Paints'], [320, 'Kalpanik Stores']], [[50, 'GST Registration No: 24AAAPS1234A1Z5'], [320, 'State Code: 24']])).toMatchObject({ issuer: 'Sagar Paints', issuerTaxId: '24AAAPS1234A1Z5' });
    // From and to are also places on a transport bill.
    expect(one('TAX INVOICE', [[50, 'From'], [330, 'To']], [[50, 'Surat'], [330, 'Delhi']]).issuer).toBeNull();
  });

  it('is the name in the letterhead, not what stands around it', () => {
    const paper = (top: Lines) => one(...top, 'GSTIN: 24AAAPS1234A1Z5', 'TAX INVOICE', 'Bill to: Kalpanik Stores', 'Invoice No: R17');
    expect(paper([[[150, '|| Shree Ganeshay Namah ||']], [[50, 'Sagar Paints & Polish']], '7, Lake Road, Kalpanik Nagar']).issuer).toBe('Sagar Paints & Polish');
    expect(paper([[[50, 'Original for Recipient'], [400, 'Mobile 9000000001']], [[50, 'Sagar Paints & Polish', 18]], 'Dealers in all kinds of colours']).issuer).toBe('Sagar Paints & Polish');
    // A name that goes on in the next line cannot be given in part.
    expect(paper(['Sagar Paints, Polish and', 'General Stores', '7, Lake Road']).issuer).toBeNull();
    expect(paper([]).issuer).toBeNull();
  });

  it('stands beside its label in a form without colons, when the form has such rows', () => {
    const form: Lines = [[[50, 'Supplier'], [250, 'Sagar Paints & Polish']], [[50, 'Invoice number'], [250, 'R17']], [[50, 'Invoice date'], [250, '3 August 2026']], [[50, 'Tax basis'], [250, 'GST included']]];
    expect(one('Tax Invoice', ...form)).toMatchObject({ issuer: 'Sagar Paints & Polish', invoiceId: 'R17', invoiceDate: '2026-08-03', taxScope: 'INCLUSIVE' });
    expect(one('Tax Invoice', form[0]!)).toMatchObject({ issuer: null });
    expect(one('Tax Invoice', [[50, 'Supplier'], [250, 'Buyer']], ...form.slice(1))).toMatchObject({ issuer: null });
  });

  it('is unknown when an address stands in one run with the name', () => {
    expect(one('Tax Invoice', 'Seller: Sagar Paints & Polish, 7 Lake Road').issuer).toBe('Sagar Paints & Polish');
    expect(one('Tax Invoice', 'Seller: Sagar, Mehta & Co, 7 Lake Road')).toMatchObject({ issuer: null, unknown: { issuer: 'UNREADABLE' } });
  });
});

describe('number, date and revision', () => {
  const invoice = (...lines: Lines) => {
    const { invoiceId, invoiceDate, revision } = one('Tax Invoice', ...lines);
    return [invoiceId, invoiceDate, revision];
  };

  it('are read when they stand together', () => {
    expect(invoice('Invoice No: R17 Date: 03/08/2026')).toEqual(['R17', '2026-08-03', null]);
    expect(invoice('Invoice No. & Date: R17 dt. 03/08/2026')).toEqual(['R17', '2026-08-03', null]);
    expect(invoice('Invoice #R17', 'Issue date: Aug 3, 2026', 'Version: 2')).toEqual(['R17', '2026-08-03', '2']);
    expect(invoice([[50, 'Invoice No. R17'], [300, 'Date'], [400, '3rd August 2026']])).toEqual(['R17', '2026-08-03', null]);
    expect(invoice('Bill No. R17 dated 03/08/2026')).toEqual(['R17', '2026-08-03', null]);
    expect(one([[50, 'INVOICE'], [400, '#R17']], 'Date: 03/08/2026')).toMatchObject({ kind: 'INVOICE', invoiceId: 'R17', invoiceDate: '2026-08-03' });
  });

  it('are not those of something else', () => {
    expect(invoice('Invoice No: R17 Due Date: 30/08/2026')[1]).toBeNull();
    expect(invoice('Invoice No: R17', 'Invoice date: 03/08/2026', 'Date: 09/08/2026')).toEqual(['R17', '2026-08-03', null]);
    expect(invoice('P.O. No: 55', 'Date: 28/07/2026', 'Invoice No: R17')).toEqual(['R17', null, null]);
    expect(invoice([[50, 'Against Order No. 12'], [300, 'Date: 28/07/2026']], 'Invoice No: R17')).toEqual(['R17', null, null]);
    expect(invoice([[50, 'Challan No.'], [150, '55'], [300, 'Date'], [380, '28/07/2026']])[1]).toBeNull();
    expect(invoice('Invoice No: R18', 'Original invoice no: R17', 'Replaces invoice no: R16')).toEqual(['R18', null, null]);
    expect(invoice('Document No: QF-12', 'Version: 3')).toEqual([null, null, null]); // the number of the form itself
    expect(invoice('Document No: R17', 'Document Date: 03/08/2026')).toEqual(['R17', '2026-08-03', null]);
    expect(invoice('Software version 3', 'Invoice No: R17')).toEqual(['R17', null, null]);
  });

  it('may write a day in many ways, and none that can be two days', () => {
    for (const text of ['03/08/2026', '3-8-2026', '3.8.2026', '03/08/26', '3-Aug-26', '3-Aug-2026', '3 Aug 2026', '3rd August, 2026', 'August 3, 2026', 'Aug 03 2026', '2026-08-03', '३ अगस्त २०२६', '३/८/२०२६']) {
      expect([text, dayIn(text)]).toEqual([text, '2026-08-03']);
    }
    for (const text of ['08/13/2026', '31/02/2026', '3 Foo 2026', 'August 2026', '3/8', '3-Aug', '030826', '']) expect([text, dayIn(text)]).toEqual([text, null]);
  });
});

describe('other papers', () => {
  it('are not taken for an invoice', () => {
    for (const title of ['CREDIT NOTE', 'Quotation', 'PROFORMA INVOICE', 'Purchase Order']) {
      expect([title, one(title, 'Invoice', 'Invoice No: R17', 'Total: INR 500').kind]).toEqual([title, null]);
      expect([title, one(title, 'Invoice No: R17', 'Total: INR 500').kind]).toEqual([title, null]);
    }
    expect(one('Tax Invoice (Original for Recipient)').kind).toBe('INVOICE');
    expect(one('BILL OF SUPPLY').kind).toBe('INVOICE');
    expect(one('Payment advice', [[50, 'Invoice'], [200, 'R17']]).kind).toBe('PAYMENT');
  });

  it('of a supplier may be a form of its own', () => {
    const form = one('Statement of the supplier on an invoice', [[50, 'Supplier'], [250, 'Sagar Paints & Polish']], [[50, 'Supplier GSTIN'], [250, '24AAAPS1234A1Z5']], [[50, 'Document no.'], [250, 'SPP/118']], [[50, 'Version'], [250, '1']],
      [[50, 'Document date'], [250, '03-Aug-2026']], [[50, 'Total as per our records (incl. GST)'], [250, 'INR 16,520.00']]);
    expect(form).toMatchObject({
      kind: 'SUPPLIER_CONFIRMATION', issuer: 'Sagar Paints & Polish', issuerTaxId: '24AAAPS1234A1Z5', invoiceId: 'SPP/118', revision: '1', invoiceDate: '2026-08-03', total: 1652000n, currency: 'INR', taxScope: 'INCLUSIVE',
    });
    expect(one('Vendor statement', [[50, 'Date'], [150, 'Invoice'], [300, 'Balance']]).kind).toBeNull(); // an account, not an answer
  });
});

describe('a bill in Hindi', () => {
  it('is read by its own labels', () => {
    expect(one('जीएसटी बिल', 'विक्रेता का नाम: सागर पेंट्स', 'जीएसटीआईएन: 24AAAPS1234A1Z5', 'बिल नंबर: SPP/118', 'बिल की तारीख: ३ अगस्त २०२६', 'संशोधन संख्या: १', 'उप-योग: ₹ १४,०००.००', 'सीजीएसटी ९%: ₹ १,२६०.००',
      'एसजीएसटी ९%: ₹ १,२६०.००', 'कुल योग: ₹ १६,५२०.००', 'अग्रिम: ₹ ५,०००.००', 'शेष राशि: ₹ ११,५२०.००')).toMatchObject({
      kind: 'INVOICE', issuer: 'सागर पेंट्स', issuerTaxId: '24AAAPS1234A1Z5', invoiceId: 'SPP/118', invoiceDate: '2026-08-03', revision: '1', total: 1652000n, currency: 'INR', taxScope: 'INCLUSIVE', unknown: { rounding: 'NOT_FOUND' },
    });
    expect(one('कर बीजक', 'क्रेता: काल्पनिक स्टोर्स', 'जीएसटी नंबर: 24BBBPB9876B1Z3', 'बीजक क्रमांक: R17', 'दिनांक: 03/08/2026', 'देय राशि: ₹ 500')).toMatchObject({
      issuer: null, issuerTaxId: null, invoiceId: 'R17', invoiceDate: '2026-08-03', total: null,
    });
    expect(one('बिल', 'कुल देय राशि (सभी करों सहित): ₹ ५०० मात्र')).toMatchObject({ total: 50000n, taxScope: 'INCLUSIVE' });
  });
});
