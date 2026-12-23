/** Turns a stored file of a case into what it says about money, and keeps each value with its place. */
import { readWorkingCopy } from '../evidence/copies/working-copy.js';
import { assertMayBeSpokenOf, assertMayProve } from '../evidence/fir-check.js';
import { assertMayOpen, SCAN_FIELDS } from '../evidence/scan-state.js';
import { KIND_FIELDS } from '../evidence/what-file-is.js';
import prisma from '../lib/db.js';
import type { PageCheck } from '../parsers/pdf/compare-readings.js';
import type { NewClaim, NewObservation } from '../provenance/check-run.service.js';
import { AppError } from '../types/app-error.js';
import type { StoredPage } from './correct-value.js';
import { OBSERVED, readDocument, type DocumentReading, type StoredPages } from './document-reader.js';
import { recordOn, runNow } from './finance-run.js';
import { decimalText, type Currency } from './money.js';
import { readStatement, type StatementField, type StatementReading } from './statement-reader.js';

const READER_VERSION = '2';
const MAX_STATEMENT_BYTES = 20 * 1024 * 1024;

/**
 * The file as it is stored, when it belongs to the case, a virus scan has cleared it and it is no FIR. What an FIR
 * says may be `spokenOf` by another source, but never the other way round.
 */
export async function openFile(caseId: string, id: string, { spokenOf = false } = {}) {
  const file = await prisma.evidenceFile.findFirst({
    where: { id, caseId, isTripwire: false },
    select: { id: true, detectedMimeType: true, pageCount: true, sizeBytes: true, sha256Hash: true, ...SCAN_FIELDS, ...KIND_FIELDS },
  });
  if (!file) throw AppError.notFound(404, 'This file is not part of the case.');
  assertMayOpen(file);
  await (spokenOf ? assertMayBeSpokenOf : assertMayProve)(file);
  return file;
}

/** Ids of the claims of one reading, by what they state. */
export interface Read<T> { reading: T; claims: Record<string, string> }

type Values = Omit<NewObservation, 'id' | 'evidenceVersionId'>[];

async function keep(
  caseId: string, fileId: string, officerId: string, basis: unknown, values: Values,
  claimsOn: (observationIds: string[]) => Omit<NewClaim, 'id'>[],
): Promise<Record<string, string>> {
  const topic = `read-amounts:${fileId}`;
  const startedAt = new Date();
  const now = await runNow(caseId, topic);
  // A file that says nothing is recorded too, so that a result can still name it.
  const found: Values = values.length ? values : [{ kind: 'document_kind', rawValue: null, normalizedValue: null, place: null }];
  const observations = found.map((value) => ({ ...value, id: crypto.randomUUID(), evidenceVersionId: fileId }));
  const { id: runId } = await recordOn(
    now,
    { caseId, topic, method: 'labelled-values', ruleVersion: READER_VERSION, basis, evidenceVersionIds: [fileId], startedAt, startedById: officerId },
    { observations, claims: claimsOn(observations.map(({ id }) => id)).map((claim) => ({ ...claim, id: crypto.randomUUID() })) },
  );
  const claims = await prisma.claim.findMany({ where: { caseId, runId }, select: { id: true, kind: true } });
  return Object.fromEntries(claims.map(({ id, kind }) => [kind, id]));
}

const TOTAL_OF = { INVOICE: 'invoice_total', SUPPLIER_CONFIRMATION: 'supplier_confirmed_total', PAYMENT: 'amount_paid' };
/** The one claim made from a paper. */
export const totalKind = ({ kind }: DocumentReading) => (kind ? TOTAL_OF[kind] : 'document_total');

/** Files read before the two readings were compared hold only words of the file's own text. A page that was left out of the comparison counts as uncertain. */
export function isUncertain(textCheck: unknown): boolean {
  const check = textCheck as PageCheck | null;
  return Boolean(check && (check.fromPicture || check.notCompared || check.values.some(({ status }) => status !== 'same')));
}

/** The words of every page of a PDF that was read completely, and the rows they come from. */
async function pagesOf(caseId: string, fileId: string) {
  const file = await openFile(caseId, fileId);
  if (file.detectedMimeType !== 'application/pdf') throw AppError.unprocessable(422, 'Amounts are read from PDF files only. This file is of another kind.');
  if (file.pageCount === null || !['COMPLETED', 'NEEDS_REVIEW'].includes(file.processingStatus)) {
    throw AppError.conflict(409, 'This file has not been read completely yet. Wait for it, or have it read again.');
  }
  const rows = await prisma.evidencePage.findMany({ where: { evidenceFileId: fileId }, orderBy: { page: 'asc' } });
  const pages: StoredPages = {
    pageCount: file.pageCount,
    pages: rows.map(({ page, width, height, rotation, words, textCheck }) => ({
      page, width, height, rotation, words: words as unknown as StoredPages['pages'][number]['words'], ...(isUncertain(textCheck) && { uncertain: true as const }),
    })),
  };
  return { rows, pages };
}

export const storedPages = async (caseId: string, fileId: string): Promise<StoredPages> => (await pagesOf(caseId, fileId)).pages;

export async function readPaper(caseId: string, fileId: string, officerId: string): Promise<Read<DocumentReading> & { pages: StoredPage[] }> {
  const { rows, pages } = await pagesOf(caseId, fileId);
  const reading = readDocument(pages);
  const { kind, issuer, issuerTaxId, invoiceId, revision, invoiceDate, taxScope, rounding, unknown, pages: coverage, total, currency } = reading;
  const claims = await keep(
    caseId, fileId, officerId, pages,
    reading.seen.map(({ field, raw, value, ...rest }) => ({ ...rest, kind: field === 'total' ? totalKind(reading) : OBSERVED[field], rawValue: raw, normalizedValue: value })),
    (observationIds) => [{
      kind: totalKind(reading), scope: { kind, issuer, issuerTaxId, invoiceId, revision, invoiceDate, taxScope, rounding, unknown, pages: coverage },
      normalizedValue: total === null ? null : decimalText(total), unit: currency, observationIds,
    }],
  );
  return { reading, claims, pages: rows.map((row) => ({ ...row, words: row.words as unknown as StoredPage['words'], textCheck: row.textCheck as PageCheck | null })) };
}

const IN_STATEMENT: Record<StatementField, string> = {
  account: 'account_number', currency: 'currency', from: 'period_start', to: 'period_end', opening: 'opening_balance', closing: 'closing_balance',
  statedEntries: 'number_of_entries',
};

export async function readStatementFile(caseId: string, fileId: string, officerId: string): Promise<Read<StatementReading>> {
  const file = await openFile(caseId, fileId);
  if (file.detectedMimeType !== 'text/csv') throw AppError.unprocessable(422, 'Statements are added up from CSV files only. This file is of another kind.');
  if (file.sizeBytes > MAX_STATEMENT_BYTES) throw AppError.unprocessable(422, 'This statement is too large to be added up.');
  // The file may be opened, so whatever keeps its bytes away is a failure, and recorded as one.
  const bytes = await readWorkingCopy(file.id).catch((cause: unknown) => { throw new Error('The stored file could not be read', { cause }); });
  const reading = readStatement(bytes);
  const { account, currency, from, to, opening, closing, statedEntries, unknown, unreadableRows, entries } = reading;

  const [first, last] = [entries[0]?.row, entries.at(-1)?.row];
  const net = entries.reduce((sum, { minor }) => sum + minor, 0n);
  const unit: Currency | null = currency;
  const atRow = (row: number) => ({ kind: 'row' as const, row, sheet: null, column: null });
  const claims = await keep(
    caseId, fileId, officerId, file.sha256Hash,
    [
      ...reading.seen.map(({ field, raw, value, row }) => ({
        kind: IN_STATEMENT[field], rawValue: raw, normalizedValue: value, unit: field === 'opening' || field === 'closing' ? unit : null, place: atRow(row),
      })),
      // The rows themselves stay in the file, whose bytes are fixed: the range is enough to add them up again.
      ...(first ? [{ kind: 'statement_entries', rawValue: `rows ${first} to ${last}`, normalizedValue: decimalText(net), unit, place: atRow(first) }] : []),
    ],
    (observationIds) => {
      const scope = { account, from, to };
      return [
        { kind: 'closing_balance', scope: { ...scope, unknown }, normalizedValue: closing === null ? null : decimalText(closing), unit, observationIds },
        {
          kind: 'opening_balance_and_entries', scope: { ...scope, opening: opening === null ? null : decimalText(opening), entriesRead: entries.length, statedEntries, unreadableRows },
          normalizedValue: opening === null ? null : decimalText(opening + net), unit, observationIds,
        },
      ];
    },
  );
  return { reading, claims };
}
