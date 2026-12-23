/** Finds the row with the headings. Banks and operators print a letterhead, the account and the period above it. */
import { applyMapping, isUsable, normaliseHeader, suggestMapping } from './header.js';
import { readWhen } from './read-when.js';
import type { TableRow } from './table.js';
import type { ColumnMapping, ImportProfileDef } from './types.js';

/** Rows looked at from the top. */
export const LOOKED_THROUGH = 300;
const DAYS_BELOW = 12;

export interface Heading {
  /** As a spreadsheet numbers it. 0: the table has no heading, its columns are only counted. */
  row: number;
  /** A heading can be printed over two rows. */
  lastRow: number;
  /** One for each column, each different. */
  labels: string[];
  /** The headings as they stand in the file. Empty when they were put together from two rows or there are none. */
  written: string[];
  page?: number;
}

/** A name for each column: what stands above it, or its number. A second "Amount" is "Amount (2)". */
export function labelsOf(cells: readonly string[], width = cells.length): string[] {
  const taken = new Set<string>();
  return Array.from({ length: Math.max(width, cells.length) }, (_, at) => {
    const written = (cells[at] ?? '').replace(/\s+/g, ' ').trim();
    const base = normaliseHeader(written) ? written : `Column ${at + 1}`;
    let label = base;
    for (let more = 2; taken.has(normaliseHeader(label)); more++) label = `${base} (${more})`;
    taken.add(normaliseHeader(label));
    return label;
  });
}

export const recordOf = (labels: readonly string[], cells: readonly string[]) =>
  Object.fromEntries(cells.map((cell, at) => [labels[at] ?? `Column ${at + 1}`, cell])) as Record<string, string>;

const isHeadingCell = (cell: string) => cell.length <= 80 && /\p{L}/u.test(cell);

function mappingOf(labels: string[], profile: ImportProfileDef): ColumnMapping {
  return suggestMapping(labels.map(normaliseHeader), profile);
}

/** Two rows of headings as one: "Withdrawal" over "Amt. (INR)", or "Amount" over "Debit" and "Credit". */
function together(upper: string[], lower: string[]): string[][] {
  const cells = Array.from({ length: Math.max(upper.length, lower.length) }, (_, at) => [upper[at]?.trim() ?? '', lower[at]?.trim() ?? ''] as const);
  return [cells.map(([over, under]) => under || over), cells.map(([over, under]) => `${over} ${under}`.trim())];
}

/** True when a day stands in the date column of one of the next rows. */
function hasDaysBelow(rows: TableRow[], from: number, labels: string[], mapping: ColumnMapping): boolean {
  for (const { cells } of rows.slice(from, from + DAYS_BELOW)) {
    const values = applyMapping(recordOf(labels, cells), mapping);
    const day = values['date'] || values['callDatetime'] || values['callDate'] || '';
    for (const order of ['DMY', 'MDY'] as const) if ('utc' in readWhen(day, undefined, { order, serials: true })) return true;
  }
  return false;
}

interface Tried extends Heading { mapping: ColumnMapping; at: number; next: number }

/** The heading at this place, over one row or two, whichever tells more columns apart. */
function tryAt(rows: TableRow[], at: number, profile: ImportProfileDef): Tried {
  const { row, cells, page } = rows[at]!;
  const single = labelsOf(cells);
  let best: Tried = { row, lastRow: row, labels: single, written: cells.map((cell) => cell.trim()), page, mapping: mappingOf(single, profile), at, next: at + 1 };
  const lower = rows[at + 1];
  if (lower && lower.row <= row + 2 && !lower.cells.some((cell) => /\d/.test(cell)) && !isRuler(lower.cells)) {
    // What the lower row says by itself is no heading over two rows: a line such as "IFS Code : SBIN0009999" often stands right above.
    const alone = Object.keys(mappingOf(labelsOf(lower.cells), profile)).length;
    for (const cellsOfBoth of together(cells, lower.cells)) {
      const labels = labelsOf(cellsOfBoth);
      const mapping = mappingOf(labels, profile);
      const isBetter = Object.keys(mapping).length > Object.keys(best.mapping).length || (isUsable(mapping, profile.fileType) && !isUsable(best.mapping, profile.fileType));
      if (isBetter && Object.keys(mapping).length > alone) best = { row, lastRow: lower.row, labels, written: [], page, mapping, at, next: at + 2 };
    }
  }
  return best;
}

/** Columns that have values but no heading are named as well: as many as most of the rows below have. */
function widened({ row, lastRow, page, labels, written, next }: Tried, rows: TableRow[]): Heading {
  const widths = new Map<number, number>();
  for (const { cells } of rows.slice(next, next + 50)) {
    const width = cells.findLastIndex((cell) => cell.trim() !== '') + 1;
    widths.set(width, (widths.get(width) ?? 0) + 1);
  }
  const [usual = 0] = [...widths].sort((x, y) => y[1] - x[1] || x[0] - y[0])[0] ?? [];
  return { row, lastRow, ...(page && { page }), written, labels: usual > labels.length ? labelsOf(labels, usual) : labels };
}

/** The row with the most known headings that has days below it. Null: no row looks like one, and the officer says which it is. */
export function findHeading(rows: TableRow[], profile: ImportProfileDef): Heading | null {
  let best: (Tried & { score: number }) | null = null;
  for (let at = 0; at < Math.min(rows.length, LOOKED_THROUGH); at++) {
    const { cells } = rows[at]!;
    if (cells.filter(isHeadingCell).length < 2) continue;
    const tried = tryAt(rows, at, profile);
    if (!isUsable(tried.mapping, profile.fileType)) continue;
    const score = Object.keys(tried.mapping).length + (hasDaysBelow(rows, tried.next, tried.labels, tried.mapping) ? 100 : 0);
    // The heading printed again on the next page tells nothing new.
    if (!best || score > best.score) best = { ...tried, score };
  }
  return best && widened(best, rows);
}

/** The heading in the row the officer named. Null: there is no such row. 0: the table has none, and begins with its first row. */
export function headingIn(rows: TableRow[], row: number, profile: ImportProfileDef): Heading | null {
  if (row === 0) {
    const width = Math.max(0, ...rows.slice(0, LOOKED_THROUGH).map(({ cells }) => cells.length));
    return { row: 0, lastRow: 0, written: [], labels: labelsOf([], width) };
  }
  const at = rows.findIndex((one) => one.row === row);
  return at < 0 ? null : widened(tryAt(rows, at, profile), rows);
}

/** Tells the headings printed again, as at the top of each page. */
export function headingAgain({ row, labels }: Heading): (cells: readonly string[]) => boolean {
  const names = new Set(row === 0 ? [] : labels.map(normaliseHeader));
  return (cells) => {
    let [filled, same] = [0, 0];
    for (const cell of cells) {
      if (cell.trim() === '') continue;
      filled++;
      if (cell.length <= 80 && names.has(normaliseHeader(cell))) same++;
    }
    return same >= 2 && same >= filled * 0.7;
  };
}

export const isRuler = (cells: readonly string[]) => cells.every((cell) => /^[\s\-=_*.#~]*$/.test(cell));
