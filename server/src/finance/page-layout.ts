/** Where things stand on a page: lines, the cells in them, and what stands under a heading. */
import type { WordPlace } from '../evidence/source-place.js';
import type { PageWords } from './document-reader.js';

export interface Cell { page: PageWords; words: WordPlace[]; text: string; x0: number; x1: number; top: number; bottom: number }
export type Line = Cell[];

export const cellOf = (page: PageWords, words: WordPlace[]): Cell => ({
  page, words, text: words.map((word) => word.text).join(' ').normalize('NFC'),
  x0: Math.min(...words.map((word) => word.x0)), x1: Math.max(...words.map((word) => word.x1)),
  top: Math.min(...words.map((word) => word.top)), bottom: Math.max(...words.map((word) => word.bottom)),
});
/** The size of its letters, near enough. */
export const heightOf = ({ words }: Cell) => Math.max(...words.map((word) => word.bottom - word.top));

/** Words on one height are a line; a wide gap in it starts a new cell. */
export function linesOf(page: PageWords): Line[] {
  const rows: WordPlace[][] = [];
  for (const word of [...page.words].sort((a, b) => a.top - b.top)) {
    const row = rows.at(-1);
    const middle = (word.top + word.bottom) / 2;
    if (row && middle < row[0]!.bottom) row.push(word);
    else rows.push([word]);
  }
  return rows.map((row) => {
    const cells: WordPlace[][] = [];
    for (const word of row.sort((a, b) => a.x0 - b.x0)) {
      const before = cells.at(-1)?.at(-1);
      if (before && word.x0 - before.x1 < 1.2 * (word.bottom - word.top)) cells.at(-1)!.push(word);
      else cells.push([word]);
    }
    return cells.map((words) => cellOf(page, words));
  });
}

/** The heading a cell stands under. Null when it stands under none, or as much under another one. */
export function headingOver(headings: Line, cell: Cell): Cell | null {
  const shared = (heading: Cell) => Math.min(heading.x1, cell.x1) - Math.max(heading.x0, cell.x0);
  const [best, next] = [...headings].sort((a, b) => shared(b) - shared(a));
  if (!best || shared(best) < -1.5 * heightOf(cell)) return null;
  return next && shared(next) > 0 && shared(next) > shared(best) / 2 ? null : best;
}

/** The first cell under a heading, a few lines below at most. */
export function cellBelow(lines: Line[], at: number, heading: Cell): { cell: Cell; at: number } | null {
  for (let i = at + 1; i < lines.length; i++) {
    const line = lines[i]!;
    if (line[0]!.page !== heading.page || line[0]!.top - heading.bottom > 4 * heightOf(heading)) return null;
    const cell = line.find((one) => headingOver(lines[at]!, one) === heading);
    if (cell) return { cell, at: i };
  }
  return null;
}
