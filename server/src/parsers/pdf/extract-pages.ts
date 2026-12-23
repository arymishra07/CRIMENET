import type { PageText } from '../types.js';
import type { WordPlace } from '../../evidence/source-place.js';
import type { ReadPage } from './compare-readings.js';
import { nextPages, readPages, type ServicePage } from './page-parts.js';

/** One physical page as it is shown: size in points, rotation and its words. */
export interface PageLayout { page: number; width: number; height: number; rotation: number; words: WordPlace[] }

export interface ReadPdf {
  /** Pages of the original that were read, blank ones counted. */
  totalPages: number;
  /** All pages of the original: more than were read, when it is very long. */
  pagesInFile: number;
  /** The pages that have text. */
  pages: PageText[];
  layout: PageLayout[];
  /** The text of the file and that of the pictures, each as it was read. */
  readings: ReadPage[];
}

export async function extractPages(buffer: Buffer, password?: string): Promise<PageText[]> {
  return (await readPdf(buffer, password)).pages;
}

/** Reading one file while somebody waits for it ends here. A file of a case is read in steps instead, see read-pages.step.ts. */
const READ_WITHIN_MS = 600_000;

export async function readPdf(buffer: Buffer, password?: string): Promise<ReadPdf> {
  const read = new Map<number, ServicePage>();
  const until = Date.now() + READ_WITHIN_MS;
  let total: number | null = null;
  let inFile = 0;
  for (let range = nextPages(read, total); range; range = nextPages(read, total)) {
    if (Date.now() > until) throw new Error('Document analysis failed: reading the PDF took too long');
    const part = await readPages(buffer, range, password);
    total = part.totalPages;
    inFile = part.pagesInFile ?? total;
    for (const page of part.pages) read.set(page.pageNumber, page);
  }
  return toReadPdf([...read.values()], total!, inFile);
}

/** The whole file out of all its pages, however many requests they came from. */
export function toReadPdf(sent: ServicePage[], totalPages: number, pagesInFile = totalPages): ReadPdf {
  const inOrder = [...sent].sort((a, b) => a.pageNumber - b.pageNumber);
  const layout: PageLayout[] = inOrder
    // A page nobody could read has its row as well, so that it is counted among those that were not compared.
    .filter((page) => (page.width > 0 && page.height > 0) || page.notCompared === 'not_read')
    .map(({ pageNumber, width, height, rotation, words }) => ({ page: pageNumber, width, height, rotation: rotation ?? 0, words: words ?? [] }));
  const readings: ReadPage[] = inOrder.flatMap(({ pageNumber, pageClass, fileReading, pictureReading, notCompared, turned, text, tables, words }) => fileReading ? [{
    page: pageNumber, file: fileReading, picture: pictureReading ?? null, notCompared: notCompared ?? null, ...(pageClass !== 'text' && { fromPicture: true, mended: { text: text ?? '', tables: tables ?? [], words: words ?? [] } }), ...(turned && { turned }),
  }] : []);
  const pages: PageText[] = inOrder.flatMap(({ pageNumber, text, tables, pageClass, confidence }) => {
    const trimmed = text?.trim() ?? '';
    return trimmed ? [{ pageNumber, totalPages, text: trimmed, tables, pageClass, confidence: confidence ?? undefined }] : [];
  });
  return { totalPages, pagesInFile, pages, layout, readings };
}
