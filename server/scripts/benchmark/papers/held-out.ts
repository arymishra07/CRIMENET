/**
 * Held-out papers: bills and letters set the way other programs and offices set them. The styles were written down
 * from what such papers commonly look like, before any of them was read, and no label was added to the reader for
 * them. They were held out up to version 1.0.0 of the list. Module M28 was built with them, so they are seen now and
 * say nothing about layouts that are new.
 */
import type { Line } from '../../../test/fixtures/finance/make-documents.js';
import { dice, indian, type Dice, type Paper, type Truth } from './kit.js';

const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const NAMES = ['Godavari Hardware Mart', 'Shree Vinayak Tiles', 'Tapti Lubricants', 'Nilgiri Hill Produce Co.', 'Mehta Bearings (India)', 'Purvanchal Seeds LLP'];
const GOODS = ['Ceramic floor tile 600 mm', 'Gear oil 5 L', 'Ball bearing 6204', 'Paddy seed, 25 kg', 'Door hinge, brass'];
const HINDI_NAMES = ['गोदावरी हार्डवेयर', 'विनायक टाइल्स भंडार', 'नर्मदा बीज केंद्र'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

interface Deal { issuer: string; taxId: string; number: string; revision: string; day: number; month: number; total: number; taxable: number }

function deal(d: Dice): Deal {
  const letters = (count: number) => Array.from({ length: count }, () => LETTERS[d.upTo(LETTERS.length)]).join('');
  const taxable = d.between(500_000, 90_000_000);
  return {
    issuer: d.pick(NAMES), taxId: `${d.between(10, 36)}${letters(5)}${d.between(1000, 9999)}${letters(1)}1Z${d.between(1, 9)}`,
    number: d.pick([`GHM/26-27/${d.between(10, 999)}`, `${d.between(1000, 9999)}`, `SVT-${d.between(100, 999)}`]), revision: String(d.between(0, 3)),
    day: d.between(1, 28), month: d.between(1, 11), taxable, total: taxable + Math.round(taxable * 0.18),
  };
}
const two = (value: number) => String(value).padStart(2, '0');
const truthOf = (it: Deal, kind: Truth['kind'], total = it.total): Truth => ({
  kind, issuer: it.issuer, issuerTaxId: it.taxId, invoiceId: it.number.toUpperCase(), revision: it.revision,
  invoiceDate: `2026-${two(it.month)}-${two(it.day)}`, total: String(total), currency: 'INR', taxScope: 'INCLUSIVE',
});
type Style = (it: Deal, d: Dice) => Omit<Paper, 'id' | 'family'>;

/** As accounting programs print it: the seller stands at the top without a label, and values stand under their labels. */
const accountingTable: Style = (it, d) => {
  const total = indian(it.total);
  const half = Math.round((it.total - it.taxable) / 2);
  return {
    pages: [[
      [[240, 'Tax Invoice']], [[50, it.issuer], [330, 'Invoice No.'], [450, 'Dated']],
      [[50, '14, Station Road, Kalpanik Nagar'], [330, it.number], [450, `${it.day}-${MONTHS[it.month - 1]}-26`]],
      [[50, `GSTIN/UIN: ${it.taxId}`], [330, 'Delivery Note'], [450, 'Mode/Terms of Payment']], [[50, 'State Name : Gujarat, Code : 24'], [330, `Rev. ${it.revision}`], [450, '30 Days']],
      [[50, 'Buyer (Bill to)']], [[50, 'Kalpanik Stores']], [[50, 'Sl'], [80, 'Description of Goods'], [300, 'Quantity'], [380, 'Rate'], [470, 'Amount']],
      [[50, '1'], [80, d.pick(GOODS)], [300, `${d.between(5, 90)} pcs`], [470, indian(it.taxable)]],
      [[200, 'Output CGST 9%'], [470, indian(half)]], [[200, 'Output SGST 9%'], [470, indian(it.total - it.taxable - half)]],
      [[80, 'Total'], [455, `Rs. ${total}`]], [[50, 'Amount Chargeable (in words)'], [510, 'E. & O.E']],
      [[50, 'This is a Computer Generated Invoice']],
    ]], look: { size: 9, lineGap: 20 }, truth: truthOf(it, 'INVOICE'), totalText: `Rs. ${total}`,
  };
};

/** The print of the tax portal: numbered parts, "document" instead of "invoice", sums in one row under short headings. */
const portalPrint: Style = (it, d) => {
  const total = indian(it.total);
  const half = Math.round((it.total - it.taxable) / 2);
  return {
    pages: [[
      [[220, 'e-Invoice']], '1. e-Invoice Details', [[50, `IRN : ${Array.from({ length: 8 }, () => d.between(1000, 9999)).join('')}`], [330, `Ack. No. : ${d.between(100000, 999999)}`]],
      '2. Transaction Details', [[50, 'Category : B2B'], [240, `Document No. : ${it.number}`], [430, 'IGST on Intra : No']],
      [[50, 'Document Type : Tax Invoice'], [240, `Document Date : ${two(it.day)}/${two(it.month)}/2026`], [430, `Revision : ${it.revision}`]],
      '3. Party Details', [[50, 'Supplier'], [330, 'Recipient']], [[50, `GSTIN : ${it.taxId}`], [330, 'GSTIN : 24QQQQQ1111Q1Z1']], [[50, it.issuer], [330, 'Kalpanik Stores']],
      '4. Details of Goods / Services', [[50, 'S.No'], [90, 'Item Description'], [300, 'Unit Price(Rs)'], [450, 'Taxable Amount(Rs)']],
      [[50, '1'], [90, d.pick(GOODS)], [300, indian(Math.round(it.taxable / 10))], [450, indian(it.taxable)]],
      [[50, "Tax'ble Amt"], [160, 'CGST Amt'], [250, 'SGST Amt'], [340, 'Round off Amt'], [450, 'Total Inv. Amt']],
      [[50, indian(it.taxable)], [160, indian(half)], [250, indian(it.total - it.taxable - half)], [340, '0.00'], [450, total]],
    ]], look: { size: 9, lineGap: 22 }, truth: truthOf(it, 'INVOICE'), totalText: total,
  };
};

/** The bill of a small service firm, made with an online template. */
const serviceBill: Style = (it, d) => {
  const total = `INR ${(it.total / 100).toLocaleString('en-US', { minimumFractionDigits: 2 })}`;
  return {
    pages: [[
      [[50, 'INVOICE'], [400, `#${it.number}`]], [[50, 'From'], [300, 'Billed to']], [[50, it.issuer], [300, 'Kalpanik Stores']], [[50, `GST no. ${it.taxId}`]],
      [[50, 'Issue date'], [180, `${it.day} ${MONTHS[it.month - 1]} 2026`]], [[50, 'Version'], [180, it.revision]], [[50, 'Payment terms'], [180, '15 days']],
      [[50, `${d.pick(['Repair', 'Site visit', 'Annual service'])}, ${d.between(2, 40)} hours`], [420, `INR ${(it.taxable / 100).toFixed(2)}`]],
      [[320, 'Subtotal'], [420, `INR ${(it.taxable / 100).toFixed(2)}`]], [[320, 'GST 18%'], [420, `INR ${((it.total - it.taxable) / 100).toFixed(2)}`]],
      [[230, 'Amount due (inclusive of GST)'], [420, total]], 'Please quote the invoice number with your payment.',
    ]], look: { font: 'Times-Roman', size: 12, lineGap: 30 }, truth: truthOf(it, 'INVOICE'), totalText: total,
  };
};

const hindiDigits = (text: string) => text.replace(/\d/g, (digit) => String.fromCharCode(0x0966 + Number(digit)));

const hindiBill: Style = (it, d) => {
  const issuer = d.pick(HINDI_NAMES);
  const total = `₹ ${hindiDigits(indian(it.total))}`;
  return {
    pages: [[
      'कर बीजक', `फर्म का नाम: ${issuer}`, `जीएसटी नंबर: ${it.taxId}`, `बीजक क्रमांक: ${it.number}`, `संशोधन: ${hindiDigits(it.revision)}`,
      `दिनांक: ${hindiDigits(`${two(it.day)}/${two(it.month)}/2026`)}`, `कर योग्य राशि: ₹ ${hindiDigits(indian(it.taxable))}`, `जीएसटी १८%: ₹ ${hindiDigits(indian(it.total - it.taxable))}`,
      `कुल देय राशि (जीएसटी सहित): ${total}`,
    ]], look: { size: 12, lineGap: 30 }, truth: { ...truthOf(it, 'INVOICE'), issuer }, totalText: total,
  };
};

/** A letter in full sentences. */
const letterReply = (it: Deal, total: number): Omit<Paper, 'id' | 'family'> => ({
  pages: [[
    it.issuer, `GSTIN ${it.taxId}`, `Date: ${two(it.day)}.12.2026`, 'To the Investigating Officer', 'Subject: your letter about our invoice', 'Sir,',
    `We confirm that our invoice no. ${it.number} (revision ${it.revision}) dated ${two(it.day)}.${two(it.month)}.2026`, `was raised for a total value of Rs. ${indian(total)} inclusive of GST.`, 'Yours faithfully, for the firm',
  ]], look: { font: 'Times-Roman', size: 12, lineGap: 26 }, truth: truthOf(it, 'SUPPLIER_CONFIRMATION', total), totalText: `Rs. ${indian(total)}`,
});
/** A form that a larger firm fills in for such questions. */
const formReply = (it: Deal, total: number): Omit<Paper, 'id' | 'family'> => ({
  pages: [[
    'Vendor statement on a document', [[50, 'Vendor'], [250, it.issuer]], [[50, 'Vendor GSTIN'], [250, it.taxId]], [[50, 'Document no.'], [250, it.number]], [[50, 'Version'], [250, it.revision]],
    [[50, 'Document date'], [250, `${two(it.day)}-${MONTHS[it.month - 1]}-2026`]], [[50, 'Status in our books'], [250, 'Posted']], [[50, 'Value as per our books (incl. GST)'], [250, `INR ${indian(total)}`]],
  ]], look: { size: 10, lineGap: 28 }, truth: truthOf(it, 'SUPPLIER_CONFIRMATION', total), totalText: `INR ${indian(total)}`,
});

const STYLES: Array<[family: string, style: Style]> = [['bill-accounting-table', accountingTable], ['bill-portal-print', portalPrint], ['bill-service-firm', serviceBill], ['bill-hindi', hindiBill]];
export const EACH = 5;
export interface Pair { id: string; family: string; invoice: string; source: string; expect: 'SUPPORTED' | 'CONTRADICTED' }

export function heldOutPapers(seed: number): { papers: Paper[]; pairs: Pair[] } {
  const papers: Paper[] = [];
  const pairs: Pair[] = [];
  STYLES.forEach(([family, style], kind) => {
    for (let i = 0; i < EACH; i++) {
      const d = dice(seed + kind * 100 + i);
      const it = deal(d);
      const bill = style(it, d);
      const agrees = i % 2 === 0;
      const total = agrees ? it.total : it.total + d.pick([-9_000, 90_000, -100, 1_000_000]);
      const letter = i % 2 === kind % 2;
      const reply = (letter ? letterReply : formReply)({ ...it, issuer: bill.truth.issuer! }, total);
      const id = `${family}-${i + 1}`;
      papers.push({ ...bill, id, family }, { ...reply, id: `${id}-reply`, family: letter ? 'reply-letter' : 'reply-form' });
      pairs.push({ id, family, invoice: id, source: `${id}-reply`, expect: agrees ? 'SUPPORTED' : 'CONTRADICTED' });
    }
  });
  return { papers, pairs };
}
