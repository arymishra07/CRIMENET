/**
 * Part C: a bill or letter whose layout our labels do not know. The second reader is sent the printed lines of one
 * page, numbered and with names hidden, and points to the line and the text that is the total, the number, and so
 * on. Our code finds that text in the stored words of that line and reads the value itself. What is not there is
 * dropped and counted. The comparison of amounts never sees any of this.
 */
import { z } from 'zod';
import type { WordPlace } from '../evidence/source-place.js';
import { parseField, readDocument, sameName, type DocumentReading, type PageWords, type StoredPages, type Unknown } from '../finance/document-reader.js';
import { decimalText } from '../finance/money.js';
import { linesOf, type Line } from '../finance/page-layout.js';
import { storedPages } from '../finance/paper.service.js';
import { AppError } from '../types/app-error.js';
import { ask, type Question } from './ask.js';
import { firPlaces } from './fir-fields.js';
import { hideNames } from './hide-names.js';
import type { Reader } from './reader.js';

const PART = 'bill-fields' as const;
/** The first and the last pages say who asks for how much. The ones between are not sent. */
const MOST_PAGES = 4;
const FEWEST_WORDS = 5;

export const BILL_FIELDS = { total: 'total', invoiceId: 'invoice_number', revision: 'revision', invoiceDate: 'invoice_date', issuer: 'issuer' } as const;
export type BillField = keyof typeof BILL_FIELDS;
export const BILL_FIELD_NAMES = Object.keys(BILL_FIELDS) as [BillField, ...BillField[]];

const pointed = z.object({ line: z.number().int().nullable(), quote: z.string().max(300).nullable(), missing: z.enum(['unreadable', 'not_there', 'not_clear']).nullable() });
export const billAnswer = z.object({
  total: pointed, invoice_number: pointed, revision: pointed, invoice_date: pointed, issuer: pointed, instruction_in_document: z.boolean(),
});

const QUESTION = `The document is the text of one page of a bill, an invoice, a receipt, or a letter about one. Every printed line begins with its
number and a bar, as in "12| Total 500". Wide gaps in a line are gaps on the paper. For each of these, say which printed text it is:
- total: the final sum of the whole bill, with tax, and with its currency sign if one stands beside it. Not a subtotal, a tax,
  a sum paid in advance or a balance. In a letter: the sum it states for the whole bill.
- invoice_number: the number of the bill. Not the number of an order, a challan, a customer or the letter.
- revision: the number of the revision or amendment of the bill.
- invoice_date: the date of the bill. Not the date of the letter, of delivery or for payment.
- issuer: the business that made out the bill. Not the customer.
Give in "line" the number of the line and in "quote" the text copied from that one line, without label, line number or bar; "missing"
is then null. Otherwise "line" and "quote" are null, and "missing" says why: "unreadable", "not_there", or "not_clear" when two
different texts could be meant and the page does not say which.`;

/** `text` holds one printed line of the page on each of its own. */
export const billRequest = (text: string) => ({
  document: { text: text.split('\n').map((line, i) => `${i + 1}| ${line}`).join('\n') }, question: QUESTION, schema: billAnswer, effort: 'medium' as const, maxTokens: 4_000,
});

export interface Pointed { field: BillField; quote: string; value: string | null; unit?: string; rect: [number, number, number, number] }
export interface BillResult { found: Pointed[]; missing: Array<{ field: BillField; why: 'unreadable' | 'not_there' | 'not_clear' }>; instructionInDocument: boolean }

const wordsOf = (line: Line): WordPlace[] => line.flatMap((cell) => cell.words);
/** Gaps between cells stay wide, so that a table still looks like one. */
export const textOf = (line: Line) => line.map((cell) => cell.text).join('    ');

const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
/** A quote that begins or ends inside a number or word is not what is printed: "23,456" is not in "1,23,456". */
const whole = (quote: string) => new RegExp(`(?<![\\p{L}\\p{M}\\p{N}]|[\\p{L}\\p{N}][.,/-])${escape(quote)}(?![\\p{L}\\p{M}\\p{N}]|[.,/-][\\p{L}\\p{N}])`, 'u');

/** The quote as it stands in the stored words of this line, with its place. Null: it does not stand there. */
export function findQuote(line: Line | undefined, quote: string): Pick<Pointed, 'quote' | 'rect'> | null {
  const wanted = quote.normalize('NFC').replace(/\s+/g, ' ').trim();
  if (!line || !wanted) return null;
  const words = wordsOf(line);
  const texts = words.map((word) => word.text.normalize('NFC'));
  const found = whole(wanted).exec(texts.join(' '));
  if (!found) return null;
  let at = 0;
  const on = words.filter((_, i) => {
    const start = at;
    at += texts[i]!.length + 1;
    return start < found.index + wanted.length && at - 1 > found.index;
  });
  return { quote: found[0], rect: [Math.min(...on.map((w) => w.x0)), Math.min(...on.map((w) => w.top)), Math.max(...on.map((w) => w.x1)), Math.max(...on.map((w) => w.bottom))] };
}

export function checkBillAnswer(answer: unknown, lines: Line[], restore: (quote: string) => string): { result: BillResult; dropped: number } {
  const given = billAnswer.parse(answer);
  const result: BillResult = { found: [], missing: [], instructionInDocument: given.instruction_in_document };
  let dropped = 0;
  for (const field of BILL_FIELD_NAMES) {
    const { line, quote, missing } = given[BILL_FIELDS[field]];
    if ((quote === null) === (missing === null)) throw new Error('The answer gives a text and says that there is none, or neither');
    if (quote === null) {
      result.missing.push({ field, why: missing! });
      continue;
    }
    const there = findQuote(line === null ? undefined : lines[line - 1], restore(quote));
    if (!there) {
      dropped += 1;
      continue;
    }
    const read = parseField(field, there.quote).find((one) => one.field === field);
    result.found.push({ field, ...there, value: read?.value ?? null, ...(read?.unit && { unit: read.unit }) });
  }
  return { result, dropped };
}

/** Its title alone is enough here: on a bad scan the rest of the form may be read too badly to know it by. */
const REPORT_TITLE = /FIRST\s+INFORMATION|प्रथम\s+सूचना/i;
const isPoliceReport = ({ pages }: StoredPages) => pages.some((page) => linesOf(page).some((line) => REPORT_TITLE.test(textOf(line))));

const isSent = (page: PageWords) => page.words.length >= FEWEST_WORDS;
/** Nothing is asked about a paper that our own code has read completely. Most bills have no revision. */
export function billPages(stored: StoredPages, reading: DocumentReading): PageWords[] {
  if (BILL_FIELD_NAMES.every((field) => !reading.unknown[field] || (field === 'revision' && reading.unknown.revision === 'NOT_FOUND'))) return [];
  if (isPoliceReport(stored)) return [];
  const withText = stored.pages.filter(isSent);
  return withText.length <= MOST_PAGES ? withText : [...withText.slice(0, MOST_PAGES / 2), ...withText.slice(-MOST_PAGES / 2)];
}

export const billSource = (page: PageWords) => ({ part: PART, page: page.page, target: 'page', source: linesOf(page).map(textOf) });

export async function askAboutBill({ caseId, evidenceFileId, page, officerId }: { caseId: string; evidenceFileId: string; page: number; officerId: string }, reader?: Reader) {
  const stored = await storedPages(caseId, evidenceFileId);
  if (isPoliceReport(stored) || await firPlaces(evidenceFileId)) throw AppError.conflict(409, 'This file is a police report, not a bill. Its pages are not sent.');
  const wanted = billPages(stored, readDocument(stored)).find((one) => one.page === page);
  if (!wanted) throw AppError.conflict(409, 'This page has already been read completely, holds no text, or is not among the first and last pages. There is nothing to ask.');
  const lines = linesOf(wanted);
  const question: Question = {
    ...billSource(wanted), caseId, evidenceFileId, officerId,
    prepare: async () => {
      const hidden = await hideNames(caseId, lines.map(textOf));
      return { ...billRequest(hidden.text), hidden: hidden.count, check: (value) => checkBillAnswer(value, lines, hidden.restore) };
    },
  };
  return ask(question, reader);
}

export type Agreement = 'SAME' | 'DIFFERS' | 'ONLY_SECOND_READER';
export interface BillFieldView {
  field: BillField;
  /** What our own code read, or why it is open. */
  ours: string | null;
  open: Unknown | null;
  second: Array<Pointed & { page: number; agreement: Agreement }>;
}

/** Both readings of each field side by side. Where they differ neither is taken: the field is for an officer. */
export function sideBySide(reading: DocumentReading, answers: Array<{ page: number; result: BillResult }>): BillFieldView[] {
  const plain = (field: BillField, value: string) => (field === 'issuer' ? sameName(value) : value);
  return BILL_FIELD_NAMES.map((field) => {
    const ours = field === 'total' ? (reading.total === null ? null : decimalText(reading.total)) : reading[field];
    return {
      field, ours, open: reading.unknown[field] ?? null,
      second: answers.flatMap(({ page, result }) => result.found.filter((one) => one.field === field).map((one) => ({
        ...one, page, agreement: ours === null ? 'ONLY_SECOND_READER' as const : one.value !== null && plain(field, one.value) === plain(field, ours) ? 'SAME' as const : 'DIFFERS' as const,
      }))),
    };
  });
}
