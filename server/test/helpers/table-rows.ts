/** The records of a file's first sheet with its headings in one row, as an import reads them. */
import { headingIn, LOOKED_THROUGH } from '../../src/importers/find-heading.js';
import { loadBuiltinProfiles } from '../../src/importers/header.js';
import { openTable } from '../../src/importers/open-table.js';
import { recordsOf, type RawRecord } from '../../src/importers/records.js';
import { firstRows } from '../../src/importers/table.js';

export async function* recordsIn(bytes: Buffer, headingRow = 1): AsyncGenerator<RawRecord> {
  const table = await openTable(bytes);
  const { rows } = await firstRows(table, 0, LOOKED_THROUGH);
  yield* recordsOf(table, 0, headingIn(rows, headingRow, (await loadBuiltinProfiles())[0]!)!);
}

export async function every<Item>(items: AsyncIterable<Item>): Promise<Item[]> {
  const all: Item[] = [];
  for await (const item of items) all.push(item);
  return all;
}
