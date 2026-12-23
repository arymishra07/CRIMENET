/** The rows below a heading as records: what stands in them, by the name of the column, and where they come from. */
import { createHash } from 'node:crypto';
import { headingAgain, isRuler, type Heading } from './find-heading.js';
import type { OpenedTable, TableRow } from './table.js';

export interface Origin {
  row: number;
  page?: number;
  /** Fingerprint of what the row says. */
  hash: string;
  /** Why the row cannot be a record, when that is plain before anything is read in it. */
  problem?: string;
}

/** Hidden, so it is neither a column nor part of what the row says. */
export const ORIGIN = Symbol('origin');
export type RawRecord = Record<string, string> & { [ORIGIN]?: Origin };

/** The same for the same words in the same columns, in whatever order the columns stand. */
export function hashRow(row: Record<string, string>): string {
  const inOrder = Object.fromEntries(Object.entries(row).sort(([a], [b]) => a.localeCompare(b)));
  return createHash('sha256').update(JSON.stringify(inOrder)).digest('hex');
}

/**
 * Makes the records of one table. The fingerprint is the one imports have always used, so that a table taken in years ago
 * is known again. It is made of the headings as they are written; where two are the same it is made of the columns' own names.
 */
function recordMaker(heading: Heading, kind: OpenedTable['kind']): (row: TableRow) => RawRecord {
  const { labels, written } = heading;
  const isPlain = new Set(written).size === written.length;
  const names = labels.map((label, at) => (isPlain && written.length > 0 ? written[at] ?? '' : label));
  const order = ['', ...[...new Set(names)].filter(Boolean).sort((a, b) => a.localeCompare(b))];
  const isAgain = headingAgain(heading);

  return ({ row, page, cells, problem }) => {
    const record: Record<string, string> = {};
    const said: Record<string, string> = {};
    let beyond = false;
    for (let at = 0; at < cells.length; at++) {
      const value = cells[at]!;
      if (at < labels.length) record[labels[at]!] = value;
      else if (value.trim() !== '') beyond = true;
      if (at < names.length || kind !== 'text') said[names[at] ?? ''] = value;
    }
    const inOrder: Record<string, string> = {};
    for (const name of order) if (said[name] !== undefined) inOrder[name] = said[name];
    const why = problem
      ?? (isRuler(cells) ? 'A line drawn across the table' : undefined)
      ?? (isAgain(cells) ? 'The headings again, as on every page' : undefined)
      ?? (beyond ? 'The row has more values than the table has columns, so it is not certain which is which' : undefined);
    const origin: Origin = { row, hash: createHash('sha256').update(JSON.stringify(inOrder)).digest('hex'), ...(page && { page }), ...(why && { problem: why }) };
    return Object.defineProperty(record, ORIGIN, { value: origin });
  };
}

export async function* recordsOf(table: OpenedTable, sheet: number, heading: Heading): AsyncGenerator<RawRecord> {
  const make = recordMaker(heading, table.kind);
  for await (const row of table.read(sheet)) if (row.row > heading.lastRow) yield make(row);
}
