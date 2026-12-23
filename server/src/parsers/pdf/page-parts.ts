/** A PDF is read some pages at a time: no request is long, and what is read can be kept before the next one. */
import { env } from '../../env.js';
import type { WordPlace } from '../../evidence/source-place.js';
import { safeFetch } from '../../utils/fetch.js';
import { refusalOf } from '../document-service.js';
import type { NotCompared } from './compare-readings.js';
import type { Reading } from './placed-text.js';

/** A page as the document service gives it. */
export interface ServicePage {
  pageNumber: number;
  text?: string;
  tables?: Reading['tables'];
  pageClass?: string;
  confidence?: number | null;
  width: number;
  height: number;
  rotation?: number;
  words?: WordPlace[];
  fileReading?: Reading;
  pictureReading?: Reading | null;
  notCompared?: NotCompared | null;
  /** By how much its picture was turned to be read, clockwise. The boxes and the size are those of the turned page. */
  turned?: number;
}

export interface PagePart {
  /** Pages that can be read: of a very long file only the first ones (limits.py). */
  totalPages: number;
  /** All pages of the file, when that is more. */
  pagesInFile?: number;
  /** At least one of the pages asked for. What is not among them did not fit into the time of one part. */
  pages: ServicePage[];
  /** The bytes that were read. */
  sha256?: string;
  seconds?: number;
}

export interface PageRange { first: number; last: number }

/** The document service takes up to 25 (limits.py). */
const PAGES_AT_ONCE = 20;

/** The first pages that are not there yet, up to the next one that is. Null: none is missing. */
export function nextPages(there: { has(page: number): boolean }, total: number | null): PageRange | null {
  let first = 1;
  while (there.has(first)) first += 1;
  if (total !== null && first > total) return null;
  let last = first;
  while (last - first + 1 < PAGES_AT_ONCE && last !== total && !there.has(last + 1)) last += 1;
  return { first, last };
}

/** The database takes neither a NUL nor half a character, and a damaged font can give both. */
function storable<T>(value: T): T {
  if (typeof value === 'string') return value.replaceAll('\0', '\ufffd').toWellFormed() as T;
  if (Array.isArray(value)) return value.map(storable) as T;
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).map(([name, part]) => [name, storable(part)])) as T;
}

export async function readPages(buffer: Buffer, { first, last }: PageRange, password?: string): Promise<PagePart> {
  if (!env.DOCUMENT_ANALYSIS_SERVICE_URL) throw new Error('DOCUMENT_ANALYSIS_SERVICE_URL is required for parsing PDFs');

  const form = new FormData();
  form.append('file', new Blob([buffer as any], { type: 'application/pdf' }), 'doc.pdf');
  form.append('first_page', String(first));
  form.append('last_page', String(last));
  if (password) form.append('password', password);
  const res = await safeFetch(`${env.DOCUMENT_ANALYSIS_SERVICE_URL}/analyze`, {
    method: 'POST', headers: { 'x-internal-service-key': env.INTERNAL_SERVICE_KEY }, body: form,
  });
  if (!res.ok) throw await refusalOf(res, 'Document analysis');

  const part = await res.json() as PagePart;
  // The count is stored and later decides which pages exist, so it has to agree with the pages sent.
  const numbers = part.pages.map((page) => page.pageNumber);
  if (!Number.isInteger(part.totalPages) || part.totalPages < 1 || numbers.length === 0 || new Set(numbers).size !== numbers.length
    || numbers.some((page) => !Number.isInteger(page) || page < first || page > Math.min(last, part.totalPages))) {
    throw new Error('Document analysis sent a page count that does not match its pages');
  }
  return { ...part, pages: storable(part.pages) };
}
