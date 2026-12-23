/** The table of a statement or call list that is a PDF with text: from the lines drawn around it, or from where its words stand. */
import type { ReadPage } from '../../parsers/pdf/compare-readings.js';
import { UNREADABLE } from '../../parsers/pdf/placed-text.js';
import { pagesText } from '../../evidence/unread-pages.js';
import { goodRows } from '../good-rows.js';
import { loadBuiltinProfiles, normaliseHeader } from '../header.js';
import type { TableRow } from '../table.js';
import type { ImportProfileDef } from '../types.js';
import { linesOf, placedRows } from './placed-rows.js';

export interface PdfTable {
  fileType: ImportProfileDef['fileType'];
  rows: TableRow[];
  notes: string[];
}

/** Every row of every ruled table, one below the other, with the lines above the first one. */
function ruledRows(pages: ReadPage[]): TableRow[] {
  const rows: TableRow[] = [];
  const add = (page: number, cells: string[]) => rows.push({ row: rows.length + 1, page, cells });
  for (const { page, file } of pages) {
    const tables = file.tables.map((table) => table.map((cells) => cells.map((cell) => (cell ?? '').replace(/\s*\n\s*/g, ' ').trim())));
    if (rows.length === 0) {
      const inTable = new Set(tables.flat(2).flatMap((cell) => cell.split(' ')).map(normaliseHeader).filter((word) => word.length > 1));
      for (const line of linesOf({ page, words: file.words })) {
        // Down to the headings: most words of that line stand in the table.
        const words = line.words.map(({ text }) => normaliseHeader(text)).filter((word) => word.length > 1);
        if (words.length > 2 && words.filter((word) => inTable.has(word)).length >= words.length * 0.8) break;
        add(page, [line.words.map(({ text }) => text).join(' ')]);
      }
    }
    for (const cells of tables.flat()) add(page, cells);
  }
  return rows;
}

/** False for a picture, and for a page whose letters the file does not name. */
const hasText = ({ file: { words } }: ReadPage) => words.filter(({ text }) => !text.includes(UNREADABLE)).length > words.length / 2;

/**
 * Null when there is no such table in the text. Nothing is taken from the picture of a page: a misread digit in an amount
 * would look like any other. `differing` are pages whose text and picture do not say the same.
 */
export async function tableOfPdf(readings: ReadPage[], differing: number[] = []): Promise<PdfTable | null> {
  const inText = readings.filter(hasText);
  if (inText.length === 0) return null;
  const ruled = ruledRows(inText);
  let best: (PdfTable & { good: number; loose: number }) | null = null;
  for (const profile of await loadBuiltinProfiles()) {
    const placed = await placedRows(inText.map(({ page, file }) => ({ page, words: file.words })), profile);
    for (const [rows, loose] of [[ruled, 0], [placed?.rows ?? [], placed?.loose ?? 0]] as const) {
      const good = await goodRows([...rows], profile);
      if (good > (best?.good ?? 0)) best = { fileType: profile.fileType, rows: [...rows], notes: [], good, loose };
    }
  }
  if (!best) return null;
  const taken = new Set(best.rows.map(({ page }) => page));
  const pictures = readings.filter((one) => !taken.has(one.page) && (one.fromPicture || !hasText(one))).map(({ page }) => page);
  const beside = readings.filter(({ page, fromPicture }) => fromPicture && taken.has(page)).map(({ page }) => page);
  const compare = differing.filter((page) => taken.has(page));
  const notes = [
    'This table was put together from the text of a PDF. Compare a few rows with the page before you import them.',
    ...(pictures.length ? [`Nothing was taken from ${pagesText(pictures)}: there is no text there, only a picture or nothing at all.`] : []),
    ...(beside.length ? [`On ${pagesText(beside)} there are words in a picture as well. They are not among these rows, so check that no row is missing.`] : []),
    ...(compare.length ? [`On ${pagesText(compare)} the text inside the file and the picture of the page differ. Look at those rows on the page first.`] : []),
    ...(best.loose ? [`Lines of text between the rows that could belong to the row above or to the one below were left out: ${best.loose}.`] : []),
  ];
  return { fileType: best.fileType, rows: best.rows, notes };
}
