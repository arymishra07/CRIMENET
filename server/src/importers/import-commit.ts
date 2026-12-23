/** Takes the rows of a table into the case. Running it again adds nothing twice: a row that is on record is known by its fingerprint. */
import type { CountryCode } from 'libphonenumber-js';
import { linkKnownOwners } from '../entity-resolution/known-owners.service.js';
import { suggestMatches } from '../entity-resolution/suggest-matches.service.js';
import { assertMayOpen, SCAN_FIELDS } from '../evidence/scan-state.js';
import type { Prisma } from '../generated/prisma/client.js';
import { requestGraphProjection, requestTowerResolve } from '../graph/request-projection.js';
import prisma from '../lib/db.js';
import { AppError } from '../types/app-error.js';
import { normaliseBankRows, type RowResult } from './bank.importer.js';
import { normaliseCdrRows } from './cdr.importer.js';
import { matchProfile } from './header.js';
import { chooseTable, openForImport, profileFor, type Choices } from './import-source.js';
import { checkHolder, findOrCreateHolder, importType, type HolderAccountInput, type ImportableType } from './import-target.js';
import { lookThrough, type Said } from './look-through.js';
import { recordsOf } from './records.js';
import { isFilled, letOthersIn, type OpenedTable } from './table.js';
import { Tally } from './tally.js';
import type { ColumnMapping, ImportCommitResult, ImportedPart, ImportProfileDef } from './types.js';
import { writeCdrBatch, writeTxBatch, type WriteResult } from './writer.js';

/** Rows held at a time. */
const SLICE = 5000;
/** Refused rows that are kept with the file, to be looked up later. All of them are counted. */
const ERRORS_KEPT = 200;

export interface CommitOptions extends Choices, Said {
  /** Classifies a file that was uploaded without a type. */
  sourceType?: ImportableType;
  /** A built-in profile; otherwise the headers choose one. */
  profileId?: string;
  /** Whose numbers stand in a call table without a country code. */
  country?: CountryCode;
  /** The statement holder, when no account id is given. Found or created. */
  holderAccount?: HolderAccountInput;
  /** Taken in without an officer, because nothing about the table was open. */
  byItself?: boolean;
}

/** What earlier imports of this file took in. Those of older versions knew only its first sheet. */
function partsBefore(previous: ImportCommitResult | null, table: OpenedTable): ImportedPart[] {
  if (!previous || previous.inserted + previous.skipped === 0) return [];
  return previous.parts ?? [{
    sheet: table.sheets[0]!.name, headingRow: 1, rowsAbove: 0, inserted: previous.inserted, skipped: previous.skipped, refusedRows: previous.errorRows.length,
  }];
}

/** The parts with this one in its place. Rows this file itself brought in earlier are not "already on record" from elsewhere. */
function withPart(parts: ImportedPart[], now: ImportedPart): ImportedPart[] {
  const before = parts.find(({ sheet }) => sheet === now.sheet);
  const merged = before ? { ...now, inserted: before.inserted + now.inserted, skipped: Math.max(0, now.skipped - before.inserted) } : now;
  return [...parts.filter((part) => part !== before), merged];
}

export async function commitImport(
  evidenceFileId: string,
  mapping: ColumnMapping | undefined,
  profile: ImportProfileDef | null,
  requesterId: string,
  holderAccountId?: string,
  options: CommitOptions = {},
): Promise<ImportCommitResult> {
  const file = await prisma.evidenceFile.findUnique({
    where: { id: evidenceFileId },
    select: { ...SCAN_FIELDS, sourceType: true, importSummary: true, caseId: true, detectedMimeType: true },
  });
  if (!file) throw AppError.notFound(404, 'Evidence file not found');
  assertMayOpen(file);
  const fileType = importType(file.sourceType, options.sourceType);
  const { caseId } = file;
  // Statements need their holder settled before any row is read.
  if (fileType === 'BANK_STATEMENT') await checkHolder(caseId, holderAccountId, options.holderAccount);

  const used = profile?.fileType === fileType ? profile : await profileFor(fileType, options.profileId);
  const { table, sheet, heading, top } = await chooseTable(await openForImport(evidenceFileId, file.detectedMimeType), used, options);
  const { name } = table.sheets[sheet]!;

  // A sheet that came in whole is not imported twice. One with rejected rows can be run again with
  // a corrected mapping: rows already in are recognised and skipped.
  const previous = file.importSummary as unknown as ImportCommitResult | null;
  const parts = partsBefore(previous, table);
  if (previous && parts.some((part) => part.sheet === name && part.refusedRows === 0 && part.inserted + part.skipped > 0)) return previous;

  if (!heading) throw AppError.unprocessable(422, 'No row of this table looks like its headings. Choose the row with the headings and try again.');
  const match = await matchProfile(heading.labels, [used], fileType);
  // A partial match is never applied without the officer seeing it first.
  const isGiven = mapping !== undefined && Object.keys(mapping).length > 0;
  if (!isGiven && !match.matched) throw AppError.unprocessable(422, 'The columns were not recognised. Choose a column mapping and try again.');
  const columns = isGiven ? mapping : match.suggestedMapping;

  // Whole columns are looked at before any row is read with them.
  const facts = await lookThrough(recordsOf(table, sheet, heading), columns, used, options);
  if (facts.dates.question && !options.dateOrder) {
    throw AppError.unprocessable(422, `Some dates of this table can only be read with the month first, such as ${facts.dates.example}. Say how its dates are written, day first or month first, and import again.`);
  }

  const tally = new Tally(ERRORS_KEPT, table.sheets.length > 1 ? name : undefined);
  const total: WriteResult = { inserted: 0, skipped: 0 };
  async function drain<Row extends { warnings: string[] }>(results: AsyncIterable<RowResult<Row>>, write: (rows: Row[]) => Promise<WriteResult>): Promise<void> {
    let held: Row[] = [];
    const flush = async () => {
      if (held.length === 0) return;
      const { inserted, skipped } = await write(held);
      total.inserted += inserted;
      total.skipped += skipped;
      held = [];
      await letOthersIn();
    };
    for await (const result of results) {
      const row = tally.take(result);
      if (row) held.push(row);
      if (held.length >= SLICE) await flush();
    }
    await flush();
  }

  const records = recordsOf(table, sheet, heading);
  const origin = { evidenceFileId, ...(table.sheets.length > 1 && { sheet: name }) };
  if (fileType === 'CDR') {
    await drain(
      normaliseCdrRows(records, columns, used, { dates: facts.dates.reading, country: options.country, firstNumber: facts.firstNumber }),
      (rows) => writeCdrBatch(rows, caseId, origin),
    );
  } else {
    // Created only once there is a row to attach to it.
    let holderId = holderAccountId;
    await drain(normaliseBankRows(records, columns, used, { dates: facts.dates.reading, hasMinus: facts.hasMinus }), async (rows) => {
      holderId ??= await findOrCreateHolder(options.holderAccount!);
      return writeTxBatch(rows, holderId, caseId, origin);
    });
  }

  // Nothing imported is a failure: nothing is recorded, so a corrected attempt can run.
  if (total.inserted + total.skipped === 0) {
    throw AppError.unprocessable(422, 'No rows could be imported. Check the column mapping and try again.', {
      rejectedRows: tally.refused,
      // Without the row values, which are personal data and reach the audit log.
      reasons: tally.reasons.map(({ reason }) => reason),
    });
  }

  // Before the import is marked done, so that a failure here can be put right by running it again.
  await linkKnownOwners(caseId);
  await suggestMatches(caseId);

  const now: ImportedPart = {
    sheet: name, headingRow: heading.row, rowsAbove: top.filter(({ row, cells }) => row < heading.row && isFilled(cells)).length, ...total, refusedRows: tally.refused, reasons: tally.reasons,
  };
  const allParts = withPart(parts, now);
  const summary: ImportCommitResult = {
    evidenceFileId,
    ...total,
    errorRows: [...(previous?.errorRows ?? []).filter((row) => row.sheet && row.sheet !== name), ...tally.errors],
    refusedRows: tally.refused,
    reasons: tally.reasons,
    parts: allParts,
    otherSheets: table.sheets.filter((one) => one.rows !== 0 && !allParts.some((part) => part.sheet === one.name)).map((one) => one.name),
    profileUsed: used.id,
    ...(options.country && { country: options.country }),
    ...(options.byItself && { byItself: true }),
  };
  await prisma.evidenceFile.update({
    where: { id: evidenceFileId },
    data: { importSummary: summary as unknown as Prisma.InputJsonValue, importProfileId: summary.profileUsed, sourceType: fileType, processingStatus: 'COMPLETED' },
  });
  await requestGraphProjection([caseId]);
  if (fileType === 'CDR') await requestTowerResolve(caseId);
  return summary;
}
