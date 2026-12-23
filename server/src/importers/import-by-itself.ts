/**
 * Takes the rows of a table in without an officer, when nothing about the table is open: what it holds, which row is the
 * heading, which columns are meant, how its days are written and whose list it is. Anything open waits for the officer, with the reason.
 */
import { audit } from '../audit/audit.service.js';
import type { EvidenceSourceType } from '../generated/prisma/enums.js';
import prisma from '../lib/db.js';
import { AppError } from '../types/app-error.js';
import { labelsOf } from './find-heading.js';
import { loadBuiltinProfiles, matchProfile, normaliseHeader } from './header.js';
import { chooseTable, openForImport, profileFor } from './import-source.js';
import { readZone } from './normalise-date.js';
import type { HolderAccountInput, ImportableType } from './import-target.js';
import { commitImport, previewImport } from './import.service.js';
import type { OpenedTable } from './table.js';
import type { ImportPreviewResult, NormalisedCdrRow } from './types.js';

/** Closing lines are refused in every statement. More than this share, and something is read wrongly. */
const REFUSED_AT_MOST = 0.1;
/** One kind must know this many columns more than the other. */
const CLEARLY = 2;

/** The step in the log of a file. */
export const IMPORT_STAGE = 'IMPORT';

export type ByItself = { taken: true; rows: number } | { taken: false; why: string };

const waits = (why: string): ByItself => ({ taken: false, why });

/** Why the rows of a table wait for an officer. Null when they are taken in, or when nothing was tried. */
export async function whyRowsWait({ id, importSummary }: { id: string; importSummary: unknown }): Promise<string | null> {
  if (importSummary) return null;
  const step = await prisma.evidenceStageLog.findFirst({ where: { evidenceFileId: id, stage: IMPORT_STAGE }, orderBy: { startedAt: 'desc' }, select: { error: true } });
  return step?.error ? `The rows of this table wait for an officer. ${step.error}` : null;
}

/** A call list or a bank statement, by its headings. Null when it is neither, or could be both. */
export async function kindOfTable(table: OpenedTable): Promise<ImportableType | null> {
  const fits: Array<{ kind: ImportableType; columns: number }> = [];
  for (const profile of await loadBuiltinProfiles()) {
    const { heading } = await chooseTable(table, profile, {});
    if (!heading) continue;
    const { matched, suggestedMapping } = await matchProfile(heading.labels, [], profile.fileType);
    if (matched) fits.push({ kind: profile.fileType, columns: Object.keys(suggestedMapping).length });
  }
  const [best, other] = fits.sort((a, b) => b.columns - a.columns);
  return best && (!other || best.columns - other.columns >= CLEARLY) ? best.kind : null;
}

/** A number without a country code is read as Indian, which a list from abroad would get wrong without anybody seeing it. */
function isFromAbroad({ table, profileMatch, stats }: ImportPreviewResult): boolean {
  if ((stats.previewRows as NormalisedCdrRow[]).some(({ targetMsisdn }) => /^\+(?!91)/.test(targetMsisdn))) return true;
  const heading = table.firstRows.findIndex(({ row }) => row === table.headingRow);
  const column = labelsOf(table.firstRows[heading]?.cells ?? []).map(normaliseHeader).indexOf(profileMatch.suggestedMapping['timeZone'] ?? '');
  return column >= 0 && table.firstRows.slice(heading + 1).some(({ cells }) => ![readZone(''), 'UTC+5:30', 'Asia/Calcutta'].includes(readZone(cells[column])));
}

/** What an officer has to decide before these rows may be taken. Null: nothing. */
function openQuestion(preview: ImportPreviewResult): string | null {
  const { fileType, table, profileMatch, dates, stats } = preview;
  if (table.headingRow === null || !profileMatch.matched) return 'The columns were not recognised. Choose the heading and the columns.';
  if (dates.question || stats.dateAmbiguous) return 'Day and month could be the other way round in this table. Say which stands first.';
  if (stats.validRows === 0 || stats.errorRows > Math.max(3, stats.totalRows * REFUSED_AT_MOST)) return `${stats.errorRows} of ${stats.totalRows} rows cannot be read. Check the columns.`;
  if (fileType === 'CDR') {
    if (isFromAbroad(preview)) return 'The list seems to come from another country. Say which country its numbers without a code belong to.';
    const isOpen = (stats.previewRows as NormalisedCdrRow[]).some((row) => row.direction === 'UNKNOWN');
    return isOpen ? 'The list does not say which calls were made and which were received. Check whose phone it belongs to.' : null;
  }
  if (stats.warnings.some(({ warning }) => warning.startsWith('The balances do not follow'))) return 'The balances do not follow from the amounts. Check the columns.';
  return table.details.accountNumber && table.details.ifsc ? null : 'The statement does not name its account number and IFSC. Enter them.';
}

function holderOf({ table: { details } }: ImportPreviewResult): HolderAccountInput {
  const { accountNumber, ifsc, bankName, holderName } = details;
  return { accountNumber: accountNumber!, ifsc: ifsc!, bankName: bankName ?? ifsc!.slice(0, 4), ...(holderName && { holderName }) };
}

/** Sheets that go on where the first one ends, as with one sheet for each month: they have the very same headings. */
async function sheetsLike(table: OpenedTable, fileType: ImportableType, first: number): Promise<number[]> {
  const profile = await profileFor(fileType);
  const headingsOf = async (sheet: number) => (await chooseTable(table, profile, { sheet })).heading?.labels.join('|');
  const headings = await headingsOf(first);
  const same: number[] = [];
  for (const [sheet, { hidden, rows }] of table.sheets.entries()) {
    if (sheet !== first && !hidden && rows !== 0 && (await headingsOf(sheet)) === headings) same.push(sheet);
  }
  return same;
}

const IMPORTABLE: ReadonlyArray<EvidenceSourceType | null> = [null, 'CDR', 'BANK_STATEMENT'];

export async function importByItself(evidenceFileId: string): Promise<ByItself> {
  const file = await prisma.evidenceFile.findUniqueOrThrow({
    where: { id: evidenceFileId }, select: { caseId: true, sourceType: true, importSummary: true, detectedMimeType: true, uploadedById: true },
  });
  if (file.importSummary) return { taken: true, rows: 0 };
  if (!IMPORTABLE.includes(file.sourceType)) return waits('The file was filed as something other than a call list or a bank statement.');

  const table = await openForImport(evidenceFileId, file.detectedMimeType);
  try {
    const kind = (file.sourceType as ImportableType | null) ?? (await kindOfTable(table));
    if (!kind) return waits('Neither a call list nor a bank statement was recognised in this table. Say what it holds.');
    // Offered on the import screen when something is left to decide.
    if (!file.sourceType) await prisma.evidenceFile.update({ where: { id: evidenceFileId }, data: { suggestedSourceType: kind } });

    const preview = await previewImport(evidenceFileId, undefined, undefined, kind);
    const open = openQuestion(preview);
    if (open) return waits(open);

    const { sheet } = preview.table;
    const options = { sourceType: kind, byItself: true, ...(kind === 'BANK_STATEMENT' && { holderAccount: holderOf(preview) }) };
    let [rows, refused] = [0, 0];
    for (const one of [sheet, ...(await sheetsLike(table, kind, sheet))]) {
      const taken = await commitImport(evidenceFileId, undefined, null, file.uploadedById ?? 'system', undefined, { ...options, sheet: one });
      rows += taken.inserted + taken.skipped;
      refused += taken.refusedRows;
    }
    await audit.record({
      action: 'SYSTEM_TASK', actorType: 'SYSTEM', outcome: 'SUCCESS', caseId: file.caseId, resourceType: 'evidence', resourceId: evidenceFileId,
      purpose: 'The rows of a table were taken in without an officer', metadata: { kind, rows, refused },
    });
    return { taken: true, rows };
  } catch (error) {
    // Something about the table itself: the officer is told. A failure of the program is tried again by the job.
    if (error instanceof AppError && error.statusCode < 500) return waits(error.message);
    throw error;
  }
}
