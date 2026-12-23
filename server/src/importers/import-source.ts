/** The table of one evidence file, the sheet to take and the row its headings stand in: found, or as the officer said. */
import { readWorkingCopy } from '../evidence/copies/working-copy.js';
import { AppError } from '../types/app-error.js';
import { findHeading, headingIn, LOOKED_THROUGH, type Heading } from './find-heading.js';
import { loadBuiltinProfiles } from './header.js';
import { openTable } from './open-table.js';
import { keptPdfTable } from './pdf/kept-table.js';
import { firstRows, type OpenedTable, type TableRow } from './table.js';
import type { ImportProfileDef } from './types.js';

export interface Choices {
  /** Place of the sheet in the workbook, from 0. */
  sheet?: number;
  /** As a spreadsheet numbers it; 0 when the table has no headings. */
  headingRow?: number;
}

export interface ChosenTable {
  table: OpenedTable;
  sheet: number;
  /** Null: no row looks like a heading and nobody has said which it is. */
  heading: Heading | null;
  /** The first rows of the sheet. */
  top: TableRow[];
}

export const PDF = 'application/pdf';

export async function openForImport(id: string, mime: string | null): Promise<OpenedTable> {
  return mime === PDF ? keptPdfTable(id) : openTable(await readWorkingCopy(id));
}

export async function profileFor(fileType: ImportProfileDef['fileType'], profileId?: string): Promise<ImportProfileDef> {
  const profile = (await loadBuiltinProfiles()).find((one) => (profileId ? one.id === profileId : one.fileType === fileType));
  if (!profile || profile.fileType !== fileType) throw AppError.badRequest(400, 'Unknown import profile');
  return profile;
}

/** The sheet the officer named, or the first one with a heading. Sheets that are hidden in Excel, or `taken` in already, come last. */
export async function chooseTable(table: OpenedTable, profile: ImportProfileDef, choices: Choices, taken: readonly string[] = []): Promise<ChosenTable> {
  const topOf = async (sheet: number) => (await firstRows(table, sheet, LOOKED_THROUGH)).rows;
  const headingFor = (top: TableRow[]): Heading | null => {
    if (choices.headingRow === undefined) return findHeading(top, profile);
    const heading = headingIn(top, choices.headingRow, profile);
    if (!heading) throw AppError.unprocessable(422, `There is nothing in row ${choices.headingRow} of this table.`);
    return heading;
  };

  if (choices.sheet !== undefined) {
    if (!table.sheets[choices.sheet]) throw AppError.unprocessable(422, 'This file has no such sheet.');
    const top = await topOf(choices.sheet);
    return { table, sheet: choices.sheet, heading: headingFor(top), top };
  }
  const last = ({ name, hidden }: OpenedTable['sheets'][number]) => Number(taken.includes(name)) * 2 + Number(hidden);
  const order = table.sheets.map((_, at) => at).sort((a, b) => last(table.sheets[a]!) - last(table.sheets[b]!) || a - b);
  let first: ChosenTable | null = null;
  for (const sheet of order) {
    if (first && taken.includes(table.sheets[sheet]!.name)) break;
    const top = await topOf(sheet);
    if (top.length === 0) continue;
    const heading = choices.headingRow === undefined ? findHeading(top, profile) : null;
    first ??= { table, sheet, heading, top };
    if (heading) return { table, sheet, heading, top };
    if (choices.headingRow !== undefined) break;
  }
  if (!first) throw AppError.unprocessable(422, 'There are no rows in this file.');
  return choices.headingRow === undefined ? first : { ...first, heading: headingFor(first.top) };
}
