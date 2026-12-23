/** Papers of the kinds that the modules were built and tested with. The ones made anew here change one thing each. */
import { DOCUMENTS, type Line } from '../../../test/fixtures/finance/make-documents.js';
import type { Paper, Truth } from './kit.js';

const same = (line: Line, change: (text: string) => string): Line => (typeof line === 'string' ? change(line) : line.map(([x, text]) => [x, change(text)]));
const edited = (name: string, from: string, to: string): Line[][] => DOCUMENTS[name]!.map((lines) => lines.map((line) => same(line, (text) => text.replace(from, to))));

const R17: Truth = { kind: 'INVOICE', issuer: 'Delta Paper Works', issuerTaxId: '27ABCDE1234F1Z5', invoiceId: 'R17', revision: '2', invoiceDate: '2026-12-01', total: '8500000', currency: 'INR', taxScope: 'INCLUSIVE' };
const REPLY: Truth = { ...R17, kind: 'SUPPLIER_CONFIRMATION', total: '2500000' };
const KT: Truth = { kind: 'INVOICE', issuer: 'Kaveri Tools & Spares', invoiceId: 'KT/204-26', revision: '0', invoiceDate: '2026-11-14', total: '12390000', currency: 'INR', taxScope: 'INCLUSIVE' };
const { invoiceDate: _, ...KT_REPLY }: Truth = { ...KT, kind: 'SUPPLIER_CONFIRMATION', issuer: 'KAVERI TOOLS & SPARES' };
const without = (truth: Truth, ...fields: Array<keyof Truth>): Truth => Object.fromEntries(Object.entries(truth).filter(([field]) => !fields.includes(field as keyof Truth)));

const paper = (id: string, pages: Line[][], truth: Truth, totalText?: string): Paper => ({ id, family: 'fixed-papers', pages, truth, totalText });

export const SEEN_PAPERS: Paper[] = [
  paper('r17', DOCUMENTS['invoice-r17']!, R17, 'INR 85,000.00'),
  paper('r17-reply', DOCUMENTS['supplier-reply-r17']!, REPLY, 'INR 25,000.00'),
  paper('r17-reference', DOCUMENTS['supplier-reply-r17-reference-only']!, without(REPLY, 'total', 'taxScope')),
  paper('r17-payment', DOCUMENTS['payment-r17']!, { kind: 'PAYMENT', invoiceId: 'R17', total: '2500000', currency: 'INR' }, 'Rs. 25,000/-'),
  paper('kt', DOCUMENTS['invoice-kt-204']!, KT, 'Rs. 1,23,900.00'),
  paper('kt-reply', DOCUMENTS['supplier-reply-kt-204']!, KT_REPLY, 'INR 123,900.00'),
  paper('r17-first-page', DOCUMENTS['invoice-r17']!.slice(0, 1), without(R17, 'total', 'taxScope')),
  paper('r17-reply-agrees', edited('supplier-reply-r17', '25,000.00', '85,000.00'), { ...REPLY, total: '8500000' }, 'INR 85,000.00'),
  paper('r17-reply-one-rupee', edited('supplier-reply-r17', '25,000.00', '84,999.00'), { ...REPLY, total: '8499900' }, 'INR 84,999.00'),
  paper('r17-reply-revision-1', edited('supplier-reply-r17', 'Revision: 2', 'Revision: 1'), { ...REPLY, revision: '1' }, 'INR 25,000.00'),
  paper('r17-reply-other-issuer', edited('supplier-reply-r17', '27ABCDE1234F1Z5', '29ZZZZZ9876K1Z3').map((lines) => lines.map((line) => same(line, (text) => text.replace('Delta Paper Works', 'Omega Paper Works')))),
    { ...REPLY, issuer: 'Omega Paper Works', issuerTaxId: '29ZZZZZ9876K1Z3' }, 'INR 25,000.00'),
  paper('r17-reply-before-tax', edited('supplier-reply-r17', '(including GST): INR 25,000.00', '(before tax): INR 72,033.90'), { ...REPLY, total: '7203390', taxScope: 'EXCLUSIVE' }, 'INR 72,033.90'),
  paper('r17-reply-dollars', edited('supplier-reply-r17', 'INR 25,000.00', 'USD 25,000.00').map((lines) => lines.map((line) => same(line, (text) => text.replace('Currency: INR', 'Currency: USD')))),
    { ...REPLY, currency: 'USD' }, 'USD 25,000.00'),
  paper('r17-reply-two-totals', edited('supplier-reply-r17', 'Rounding: none', 'Invoice total: INR 85,000.00'), without(REPLY, 'total')),
  paper('r17-reply-round-off', edited('supplier-reply-r17', '25,000.00', '84,999.60'), { ...REPLY, total: '8499960' }, 'INR 84,999.60'),
];
