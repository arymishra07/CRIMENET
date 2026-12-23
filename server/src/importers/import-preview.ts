/** What an import would do, before anything is stored. Of a long table only the first part is read, so the answer comes in seconds. */
import prisma from '../lib/db.js';
import type { CountryCode } from 'libphonenumber-js';
import { assertMayOpen, SCAN_FIELDS } from '../evidence/scan-state.js';
import { AppError } from '../types/app-error.js';
import { detailsOf, linesShown } from './above-table.js';
import { BalanceCheck } from './balance-check.js';
import { normaliseBankRows } from './bank.importer.js';
import { cleanCell } from './cell-values.js';
import { normaliseCdrRows } from './cdr.importer.js';
import { matchProfile, normaliseHeader } from './header.js';
import { chooseTable, openForImport, profileFor, type Choices, type ChosenTable } from './import-source.js';
import { importType, type ImportableType } from './import-target.js';
import { lookThrough, type Said } from './look-through.js';
import { recordsOf, type RawRecord } from './records.js';
import { Tally } from './tally.js';
import type { ColumnMapping, ColumnView, ImportCommitResult, ImportPreviewResult, ImportProfileDef, NormalisedCdrRow, NormalisedTxRow, TableView } from './types.js';

/** Rows of the table that are read for the preview. */
const LOOKED_AT = 2000;
const SHOWN = 20;
const ERRORS_SHOWN = 50;
const ROWS_TO_CHOOSE_FROM = 60;
const SAMPLES = 3;

const short = (text: string, most: number) => (text.length > most ? `${text.slice(0, most)}…` : text);

function viewOf({ table, sheet, heading, top }: ChosenTable, fileType: ImportableType, complete: boolean): TableView {
  const above = heading ? top.filter(({ row }) => row < heading.row) : [];
  const below = complete && heading ? top.filter(({ row }) => row > heading.lastRow) : [];
  return {
    sheets: table.sheets,
    sheet,
    headingRow: heading?.row ?? null,
    ...(heading?.page && { headingPage: heading.page }),
    rowsAbove: above.length,
    above: linesShown(above),
    // Some banks print the name and the account under the table.
    details: detailsOf([...above, ...below.filter(({ cells }) => cells.filter(Boolean).length <= 3)], fileType),
    firstRows: top.slice(0, ROWS_TO_CHOOSE_FROM).map(({ row, page, cells }) => ({ row, ...(page && { page }), cells: cells.slice(0, 12).map((cell) => short(cell, 60)) })),
    notes: table.notes,
    complete,
  };
}

/** Every column with a name or a value, and what its first values look like. */
function columnsOf(labels: string[], rows: RawRecord[]): ColumnView[] {
  return labels.flatMap((label, at) => {
    const samples = [...new Set(rows.map((row) => cleanCell(row[label])).filter(Boolean))].slice(0, SAMPLES).map((value) => short(value, 40));
    const isNameless = label === `Column ${at + 1}`;
    return isNameless && samples.length === 0 ? [] : [{ key: normaliseHeader(label), label, samples }];
  });
}

export async function previewImport(
  evidenceFileId: string,
  overrideMapping?: ColumnMapping,
  overrideProfile?: ImportProfileDef,
  declaredType?: ImportableType,
  country?: CountryCode,
  choices: Choices & Said = {},
): Promise<ImportPreviewResult> {
  const file = await prisma.evidenceFile.findUnique({ where: { id: evidenceFileId }, select: { ...SCAN_FIELDS, sourceType: true, detectedMimeType: true, importSummary: true } });
  if (!file) throw AppError.notFound(404, 'Evidence file not found');
  assertMayOpen(file);
  const fileType = importType(file.sourceType, declaredType);
  const profile = overrideProfile?.fileType === fileType ? overrideProfile : await profileFor(fileType);

  const taken = (file.importSummary as Partial<ImportCommitResult> | null)?.parts?.map((part) => part.sheet);
  const chosen = await chooseTable(await openForImport(evidenceFileId, file.detectedMimeType), profile, choices, taken);
  const { table, sheet, heading } = chosen;
  const labels = heading?.labels ?? [];
  const profileMatch = await matchProfile(labels, [profile], fileType);
  const mapping = overrideMapping ?? profileMatch.suggestedMapping;

  const rows: RawRecord[] = [];
  let complete = true;
  if (heading) {
    for await (const row of recordsOf(table, sheet, heading)) {
      if (rows.length === LOOKED_AT) {
        complete = false;
        break;
      }
      rows.push(row);
    }
  }
  async function* again() { yield* rows; }

  const facts = await lookThrough(again(), mapping, profile, choices);
  const tally = new Tally(ERRORS_SHOWN);
  const previewRows: Array<NormalisedCdrRow | NormalisedTxRow> = [];
  const results = fileType === 'CDR'
    ? normaliseCdrRows(again(), mapping, profile, { dates: facts.dates.reading, country, firstNumber: facts.firstNumber })
    : normaliseBankRows(again(), mapping, profile, { dates: facts.dates.reading, hasMinus: facts.hasMinus });
  const balances = new BalanceCheck();
  for await (const result of results) {
    const row = tally.take<NormalisedCdrRow | NormalisedTxRow>(result);
    if (row && 'balanceAfter' in row) balances.add(row);
    if (row && previewRows.length < SHOWN) previewRows.push(row);
  }

  const doubt = balances.doubt;
  return {
    evidenceFileId,
    fileType,
    profileMatch,
    table: viewOf(chosen, fileType, complete),
    columns: columnsOf(labels, rows.slice(0, 50)),
    dates: { order: facts.dates.reading.order, question: facts.dates.question, example: facts.dates.example, swapped: facts.dates.swapped },
    ...(fileType === 'CDR' && { firstNumber: facts.firstNumber }),
    stats: {
      totalRows: tally.rows,
      validRows: tally.rows - tally.refused,
      errorRows: tally.refused,
      warningRows: tally.withWarnings,
      dateAmbiguous: tally.warnings.some(({ warning }) => warning.startsWith('Day and month')),
      previewRows: previewRows as NormalisedTxRow[],
      errors: tally.errors,
      reasons: tally.reasons,
      warnings: [...(doubt ? [{ warning: doubt, rows: tally.rows - tally.refused }] : []), ...tally.warnings],
      detectedProfile: profileMatch.profile?.name ?? null,
    },
  };
}
