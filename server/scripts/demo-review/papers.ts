/**
 * Draws the invented papers of the demo as PDF files. It knows what is written on each paper and nothing
 * about what a comparison should make of it: the expected results are in expected.json, which only
 * check.ts reads.
 */
import { buffer } from 'node:stream/consumers';
import { DOCUMENTS, drawPages, type Line, type Look } from '../../test/fixtures/finance/make-documents.js';

export interface Paper { name: string; bytes: Buffer }
/** What was written on the two papers made from the seed, in paise. */
export interface Written { seed: number; invoice: string; reply: string }

/** The same seed always draws the same two papers. */
function dice(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
  const upTo = (max: number) => Math.floor(next() * max);
  return {
    upTo,
    between: (low: number, high: number) => low + upTo(high - low + 1),
    pick: <T>(from: readonly T[]): T => from[upTo(from.length)]!,
    shuffle: <T>(items: T[]): T[] => items.map((item) => ({ item, at: next() })).sort((a, b) => a.at - b.at).map(({ item }) => item),
  };
}
type Dice = ReturnType<typeof dice>;

const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November'];
const FIRST = ['Sahyadri', 'Blue Lotus', 'Narmada', 'Konark', 'Silver Oak', 'Deccan', 'Himgiri', 'Palash'];
const SECOND = ['Traders', 'Engineering', 'Office Supplies', 'Electricals', 'Packaging & Print', 'Timber Works'];
const THIRD = ['', ' Pvt Ltd', ' LLP', ' and Sons'];

function sum(paise: number, d: Dice): string {
  const [rupees, rest] = [Math.floor(paise / 100), String(paise % 100).padStart(2, '0')];
  const grouped = d.pick([rupees.toLocaleString('en-IN'), rupees.toLocaleString('en-US'), String(rupees)]);
  return `${d.pick(['INR ', 'Rs. ', 'Rs ', 'INR '])}${grouped}.${rest}`;
}

/** One label and its value: side by side in two columns, or in one run of text. */
type Row = (label: string, value: string) => Line;

function lookOf(d: Dice): { look: Look; row: Row } {
  const look = { font: d.pick(['Helvetica', 'Times-Roman', 'Courier']), size: d.between(9, 12), lineGap: d.between(18, 28), left: d.between(40, 80) };
  const [columns, second] = [d.pick([true, false]), d.between(240, 320)];
  return { look, row: (label, value) => (columns ? [[look.left, label], [second, value]] : `${label}: ${value}`) };
}

function fromSeed(seed: number): { papers: Array<{ name: string; pages: Line[][]; look: Look }>; written: Written } {
  const d = dice(seed);
  const letters = (count: number) => Array.from({ length: count }, () => LETTERS[d.upTo(LETTERS.length)]).join('');
  const total = d.between(1_000_000, 999_999_999);
  // Half the time the reply names the same sum; otherwise another one, sometimes only a digit away.
  const confirmed = d.pick([total, total, d.between(1_000_000, 999_999_999), total + d.pick([100, 90_000, 1_000_000])]);

  const supplier = `${d.pick(FIRST)} ${d.pick(SECOND)}${d.pick(THIRD)}`;
  const taxId = `${d.between(10, 36)}${letters(5)}${d.between(1000, 9999)}${letters(1)}1Z${d.between(1, 9)}`;
  const number = d.pick([`${letters(3)}/${d.between(100, 9999)}/26`, `INV-2026-${d.between(1000, 99_999)}`, `${letters(1)}${d.between(10, 999)}`]);
  const revision = String(d.between(0, 6));
  const [day, month] = [d.between(1, 28), d.between(1, 11)];
  const date = () => d.pick([`${day}/${month}/2026`, `${day} ${MONTHS[month - 1]} 2026`, `${String(day).padStart(2, '0')}-${String(month).padStart(2, '0')}-2026`]);

  const invoice = lookOf(d);
  const taxable = Math.round(total / 1.18);
  const items: Line[] = Array.from({ length: d.between(1, 6) }, (_, i) => `${i + 1}. ${d.pick(['Steel shelf', 'Printed form', 'Cable drum', 'Office chair', 'Packing case'])}, ${d.between(2, 400)} pieces`);
  const head = [
    invoice.row(d.pick(['Issued by', 'Seller', 'Supplier', 'Vendor name', 'Sold by']), supplier), invoice.row(d.pick(['GSTIN', 'Supplier GSTIN', 'Seller GSTIN']), taxId),
    ...d.shuffle([
      invoice.row(d.pick(['Invoice No', 'Invoice number', 'Bill No', 'Invoice ref']), number), invoice.row(d.pick(['Revision', 'Rev', 'Rev No', 'Revision number']), revision),
      invoice.row(d.pick(['Invoice date', 'Date of invoice', 'Dated', 'Date']), date()),
    ]),
  ];
  const sums = [
    invoice.row('Taxable value', sum(taxable, d)), invoice.row(d.pick(['GST at 18 %', 'IGST 18 %']), sum(total - taxable, d)),
    invoice.row(d.pick(['Grand total (including GST)', 'Invoice total incl. GST', 'Total amount (incl. tax)', 'Total payable including GST', 'Total invoice value (with GST)']), sum(total, d)),
  ];
  const title = d.pick(['TAX INVOICE', 'GST Invoice', 'Commercial Invoice', 'Invoice']);
  const body: Line[][] = d.pick([true, false]) ? [[title, ...head, ...items, ...sums]] : [[title, ...head, ...items], sums];
  const pages = body.map((lines, i) => [...lines, `Page ${i + 1} of ${body.length}`]);

  const reply = lookOf(d);
  const letter: Line[] = [
    d.pick(['SUPPLIER CONFIRMATION', 'Seller reply', 'Vendor response', 'Invoice confirmation']),
    d.pick(['With reference to your letter we state the following.', 'This answers your request of last week.', 'We have looked into our books.']),
    ...d.shuffle([
      reply.row(d.pick(['Supplier', 'Issued by', 'Seller']), d.pick([supplier, supplier.toUpperCase()])), reply.row('GSTIN', taxId),
      reply.row(d.pick(['Invoice number', 'Bill No', 'Invoice No']), number), reply.row(d.pick(['Revision', 'Rev']), revision),
      reply.row(d.pick(['Invoice date', 'Date of the invoice']), date()),
      reply.row(d.pick(['Confirmed total (including GST)', 'Total amount incl. GST', 'Invoice total (with tax)']), sum(confirmed, d)),
    ]),
  ];
  return {
    papers: [{ name: 'invoice-from-seed', pages, look: invoice.look }, { name: 'supplier-reply-from-seed', pages: [letter], look: reply.look }],
    written: { seed, invoice: String(total), reply: String(confirmed) },
  };
}

const FIXED = ['invoice-r17', 'supplier-reply-r17', 'payment-r17', 'invoice-kt-204', 'supplier-reply-kt-204'];

export async function makePapers(seed: number): Promise<{ papers: Paper[]; written: Written }> {
  const { papers, written } = fromSeed(seed);
  const all = [...FIXED.map((name) => ({ name, pages: DOCUMENTS[name]!, look: {} })), ...papers];
  return { papers: await Promise.all(all.map(async ({ name, pages, look }) => ({ name, bytes: await buffer(drawPages(pages, look)) }))), written };
}
