/**
 * A copy of one evidence file for a package or a working copy, as plain text or a plain table. It is written
 * anew from the text of the file, so nothing hidden in the original can travel with it: no attachments, no
 * thumbnails, no properties, no text under a picture that nobody looked at. The names and numbers of protected
 * people are taken out by the rules used on screen. Whatever cannot be redacted without doubt is left out.
 */
import { parse as parseCsv } from 'csv-parse/sync';
import { cellText, detectDelimiter } from '../importers/reader.js';
import { docxText } from '../parsers/doc/extract-doc.js';
import type { PageCheck } from '../parsers/pdf/compare-readings.js';
import { PlacedText, UNREADABLE, type ReadWord } from '../parsers/pdf/placed-text.js';
import type { Protection } from '../sensitive/protected-text.js';
import { UNCLEAR_TEXT } from './clean-text.js';
import { NOT_CARRIED, type LeftOutCode, type PageLeftOut } from './copy-words.js';

const MAX_BYTES = 20 * 1024 * 1024;
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
/** Long runs of code letters: a file inside the text, which no search for a name can see into. */
const CODED = /(?:[A-Za-z0-9+/_=-]{60,}\s*){4,}|[A-Za-z0-9+/_=-]{240,}/g;
/** A line of dashes is long too, but uses few letters. */
const holdsCode = (text: string) => (text.match(CODED) ?? []).some((run) => new Set(run).size > 10);

export interface StoredPage { page: number; words: unknown; textCheck: unknown }
export interface CopySource {
  type: string | null;
  sizeBytes: number;
  /** For a PDF: null until every page has been read. */
  pageCount: number | null;
  pages: StoredPage[];
}
export interface RedactedCopy {
  text: string;
  /** Added to the name of the original. */
  extension: '.txt' | '.csv';
  mimeType: 'text/plain' | 'text/csv';
  notCarriedOver: readonly string[];
  /** Pages of the copy, and those it leaves out. Empty for files without pages. */
  pages: number[];
  pagesLeftOut: Array<{ page: number; code: PageLeftOut }>;
}
export type CopyResult = { copy: RedactedCopy } | { leftOut: LeftOutCode };

const isCopy = (text: string) => `Redacted copy made by CrimeNet. This is not the original file.\n\n${text}\n`;

/** UTF-8, or UTF-16 that says so. Any other text could spell a name in letters this server does not know. */
export function certainText(bytes: Buffer): string | null {
  const [first, second] = bytes;
  const encoding = first === 0xff && second === 0xfe ? 'utf-16le' : first === 0xfe && second === 0xff ? 'utf-16be' : 'utf-8';
  try {
    const text = new TextDecoder(encoding, { fatal: true }).decode(bytes);
    return /[\u0000-\u0008\u000e-\u001f\ufffd]/.test(text) ? null : text;
  } catch {
    return null;
  }
}

/** A name inside a JSON string can be written in codes, so each string is read, masked and written again. */
const maskJson = (text: string, mask: Protection['mask']) => mask(text.replace(/"(?:[^"\\]|\\.)*"/g, (literal) => {
  try {
    return JSON.stringify(mask(JSON.parse(literal) as string));
  } catch {
    return literal;
  }
}));

/** A cell that a spreadsheet would run as a formula gets an apostrophe. A negative number is only a number. */
function csvCell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) && !/^[+-]?[\d.,]+$/.test(value) ? `'${value}` : value;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}
/** One value that may name a protected person stays out alone, so that the rest of a table can be handed out. */
const csvOf = (rows: string[][], { mask, doubt }: Protection) => rows.map((row) => row.map((cell) => {
  const masked = mask(cell);
  return csvCell(doubt(masked) === 'MAYBE_NAMED' ? UNCLEAR_TEXT : masked);
}).join(',')).join('\n');

function csvRows(text: string): string[][] | null {
  try {
    const rows = parseCsv(text, {
      delimiter: detectDelimiter(text.slice(0, 2048)), columns: false, bom: true, relax_column_count: true, skip_empty_lines: false, info: true,
    }) as unknown as Array<{ record: string[]; info: { lines: number } }>;
    return [['row'], ...rows.map(({ record, info }) => [String(info.lines - (record.join('').split('\n').length - 1)), ...record])];
  } catch {
    return null;
  }
}

async function sheetRows(bytes: Buffer): Promise<string[][] | null> {
  const ExcelJS = await import('exceljs');
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(bytes as never);
  } catch {
    return null;
  }
  const rows: string[][] = [['sheet', 'row']];
  for (const sheet of workbook.worksheets) {
    const name = sheet.state === 'visible' ? sheet.name : `${sheet.name} (hidden sheet)`;
    sheet.eachRow((row) => {
      const cells: string[] = [];
      row.eachCell({ includeEmpty: true }, (cell) => void cells.push(cellText(cell.value)));
      rows.push([name, String(row.number), ...cells]);
    });
  }
  return rows;
}

function doubtAbout(page: StoredPage, words: ReadWord[]): PageLeftOut | null {
  const check = page.textCheck as PageCheck | null;
  if (check?.fromPicture) return 'FROM_PICTURE';
  if (check?.notCompared === 'no_text') return 'NO_TEXT';
  if (!check || check.notCompared) return 'NOT_COMPARED';
  if (check.values.some(({ status }) => status !== 'same')) return 'DIFFERS';
  return words.some((word) => word.text.includes(UNREADABLE)) ? 'UNREADABLE' : null;
}

/** `body` is what came from the file, without the words this server adds. */
type Written = { copy: RedactedCopy; body: string } | { leftOut: LeftOutCode };

function pdfCopy({ pageCount, pages }: CopySource, protection: Protection): Written {
  if (pageCount === null || pages.length !== pageCount) return { leftOut: 'NOT_READ' };
  const kept: Array<{ page: number; text: string }> = [];
  const pagesLeftOut: RedactedCopy['pagesLeftOut'] = [];
  for (const stored of pages) {
    const words = (stored.words ?? []) as ReadWord[];
    const doubt = doubtAbout(stored, words);
    const text = doubt ? '' : protection.mask(new PlacedText(words).text);
    const code = doubt ?? protection.doubt(text);
    if (code) pagesLeftOut.push({ page: stored.page, code });
    else kept.push({ page: stored.page, text });
  }
  if (kept.length === 0) return { leftOut: 'NO_CERTAIN_TEXT' };
  const text = pages.map(({ page }) => {
    const found = kept.find((one) => one.page === page);
    return `--- Page ${page} of ${pageCount} ---\n${found ? found.text : '[This page is left out. The manifest says why.]'}`;
  }).join('\n\n');
  return {
    body: kept.map((one) => one.text).join('\n'),
    copy: { text: isCopy(text), extension: '.txt', mimeType: 'text/plain', notCarriedOver: NOT_CARRIED.PDF, pages: kept.map(({ page }) => page), pagesLeftOut },
  };
}

/** The kinds that are out whatever they hold. */
export function outright({ type, sizeBytes }: Pick<CopySource, 'type' | 'sizeBytes'>): LeftOutCode | null {
  if (type?.startsWith('image/')) return 'PICTURE';
  if (type?.startsWith('audio/') || type?.startsWith('video/')) return 'RECORDING';
  if (!type || !['application/pdf', DOCX, XLSX, 'text/plain', 'text/csv', 'application/json'].includes(type)) return 'OLD_FORMAT';
  return sizeBytes > MAX_BYTES ? 'TOO_LARGE' : null;
}

export async function redactedCopy(source: CopySource, bytes: Buffer, protection: Protection): Promise<CopyResult> {
  const out = outright(source);
  if (out) return { leftOut: out };
  if (protection.withoutName > 0) return { leftOut: 'NAME_NOT_ON_RECORD' };
  const { mask } = protection;

  let result: Written;
  if (source.type === 'application/pdf') {
    result = pdfCopy(source, protection);
  } else if (source.type === XLSX || source.type === 'text/csv') {
    const plain = source.type === XLSX ? null : certainText(bytes);
    const rows = source.type === XLSX ? await sheetRows(bytes) : plain === null ? null : csvRows(plain);
    if (!rows) return { leftOut: 'UNREADABLE' };
    const notCarriedOver = source.type === XLSX ? NOT_CARRIED.SHEET : NOT_CARRIED.TEXT;
    const text = csvOf(rows, protection);
    result = { body: text, copy: { text, extension: '.csv', mimeType: 'text/csv', notCarriedOver, pages: [], pagesLeftOut: [] } };
  } else {
    const word = source.type === DOCX;
    const text = word ? await docxText(bytes).then((read) => read || null, () => null) : certainText(bytes);
    if (text === null) return { leftOut: 'UNREADABLE' };
    const masked = source.type === 'application/json' ? maskJson(text, mask) : mask(text);
    const notCarriedOver = word ? NOT_CARRIED.WORD : NOT_CARRIED.TEXT;
    result = { body: masked, copy: { text: isCopy(masked), extension: '.txt', mimeType: 'text/plain', notCarriedOver, pages: [], pagesLeftOut: [] } };
  }
  if ('leftOut' in result) return result;
  if (holdsCode(result.body)) return { leftOut: 'EMBEDDED_DATA' };
  const named = protection.doubt(result.body);
  return named ? { leftOut: named } : { copy: result.copy };
}

/** The name of the copy. A name that would still say who is protected is replaced by a number. */
export function copyName(original: string, extension: string, protection: Protection, number: number): string {
  const name = cleanName(original, protection, number);
  return name.toLowerCase().endsWith(extension) ? name : `${name}${extension}`;
}

export function cleanName(original: string, protection: Protection, number: number): string {
  const masked = protection.mask(original);
  return protection.stillNamed(masked) || protection.withoutName > 0 ? `file ${number}` : masked;
}
