/** How many rows of a table could be taken in as they are, and as what. It tells a statement from any other text. */
import { normaliseBankRows } from './bank.importer.js';
import { normaliseCdrRows } from './cdr.importer.js';
import { findHeading, LOOKED_THROUGH } from './find-heading.js';
import { loadBuiltinProfiles, normaliseHeader, suggestMapping } from './header.js';
import { lookThrough } from './look-through.js';
import { recordsOf } from './records.js';
import { firstRows, inTurns, type OpenedTable, type TableRow } from './table.js';
import type { ImportProfileDef } from './types.js';

export const openRows = (rows: TableRow[], kind: OpenedTable['kind'] = 'pdf', notes: string[] = []): OpenedTable => ({
  kind, notes, sheets: [{ name: '', hidden: false, rows: rows.length }],
  read: () => inTurns(rows),
});

export async function goodRows(rows: TableRow[], profile: ImportProfileDef): Promise<number> {
  const heading = findHeading(rows.slice(0, LOOKED_THROUGH), profile);
  if (!heading) return 0;
  const table = openRows(rows);
  const mapping = suggestMapping(heading.labels.map(normaliseHeader), profile);
  const facts = await lookThrough(recordsOf(table, 0, heading), mapping, profile, {});
  const results = profile.fileType === 'CDR'
    ? normaliseCdrRows(recordsOf(table, 0, heading), mapping, profile, { dates: facts.dates.reading, firstNumber: facts.firstNumber })
    : normaliseBankRows(recordsOf(table, 0, heading), mapping, profile, { dates: facts.dates.reading, hasMinus: facts.hasMinus });
  let good = 0;
  for await (const result of results) if (!('error' in result)) good++;
  return good;
}

/** What kind of table a text file holds, judged by its first rows. Null: it is a text like any other. */
export async function typeOfTable(table: OpenedTable): Promise<ImportProfileDef['fileType'] | null> {
  const { rows } = await firstRows(table, 0, LOOKED_THROUGH);
  let best: { type: ImportProfileDef['fileType']; good: number } | null = null;
  for (const profile of await loadBuiltinProfiles()) {
    const good = await goodRows(rows, profile);
    if (good > (best?.good ?? 1)) best = { type: profile.fileType, good };
  }
  return best?.type ?? null;
}
