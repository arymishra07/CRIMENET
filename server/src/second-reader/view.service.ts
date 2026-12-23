/** What an officer sees of the second reader on a file, and an administrator of the whole of it. Nothing is asked here. */
import { assertMayStill, assertNotOwnWork } from '../auth/own-work.js';
import { SECOND_READER_FEATURES } from '../config/claude-models.js';
import { env } from '../env.js';
import { mayBeProof } from '../evidence/fir-check.js';
import { mayOpen, SCAN_FIELDS } from '../evidence/scan-state.js';
import { WHAT_FIELDS } from '../evidence/what-file-is.js';
import { readDocument } from '../finance/document-reader.js';
import { storedPages } from '../finance/paper.service.js';
import type { SecondReading } from '../generated/prisma/client.js';
import prisma from '../lib/db.js';
import { AppError } from '../types/app-error.js';
import { failureText, sourceKeyOf } from './ask.js';
import { billPages, billSource, sideBySide, type BillResult } from './bill-fields.js';
import { dollars, monthStart, spentThisMonth } from './calls.js';
import { firPlaces, firSource, sameAs, type FirResult } from './fir-fields.js';
import type { Region } from './reader.js';
import type { SecondReaderStatus, SecondReaderView } from './second-reader.schemas.js';
import { approvalNow, featuresOn, monthlyLimit, PROVIDER, refusalFor, refusalText, refusedBySettings } from './settings.js';

const wordsFor = (refusal: Parameters<typeof refusalText>[0] | null) => (refusal ? refusalText(refusal) : null);

type Asked = SecondReaderView['report'][number]['asked'];
const askedOf = (row: SecondReading | undefined): Asked => (row ? {
  state: row.state, why: row.error && failureText(row.error), model: row.answeredBy, at: row.startedAt.toISOString(),
  instructionInDocument: Boolean((row.result as { instructionInDocument?: boolean } | null)?.instructionInDocument), dropped: row.dropped,
} : null);

/** Newest first. An answer counts before a later failure. */
const lastOf = (rows: SecondReading[], key: string) => {
  const same = rows.filter((row) => row.sourceKey === key);
  return same.find((row) => row.state === 'DONE') ?? same[0];
};

const NOTHING: SecondReaderView = { parts: [], report: [], bill: null };

export async function secondReaderView(evidenceFileId: string): Promise<SecondReaderView> {
  const on = featuresOn();
  if (on.length === 0) return NOTHING;
  const file = await prisma.evidenceFile.findUnique({
    where: { id: evidenceFileId },
    select: { id: true, caseId: true, sha256Hash: true, pageCount: true, isTripwire: true, ...SCAN_FIELDS, ...WHAT_FIELDS },
  });
  if (!file || file.isTripwire || !mayOpen(file)) return NOTHING;
  const { caseId, sha256Hash } = file;
  const parts = await Promise.all(on.map(async (part) => ({ part, refusal: wordsFor(await refusalFor(part, caseId)) })));
  const rows = await prisma.secondReading.findMany({ where: { evidenceFileId, caseId }, orderBy: { startedAt: 'desc' } });
  const places = await firPlaces(evidenceFileId);

  const report = places && on.includes('fir-fields') ? places.map((place) => {
    const row = lastOf(rows, sourceKeyOf({ ...firSource(sha256Hash, place), evidenceFileId }));
    const { text, missing } = (row?.result ?? {}) as unknown as Partial<FirResult>;
    const { field, page, file: inFile, picture } = place;
    return { field, page, file: inFile, picture, asked: askedOf(row), third: text === undefined ? null : { text, missing: missing ?? null, sameAs: sameAs(place, text) } };
  }) : [];

  const readable = file.detectedMimeType === 'application/pdf' && file.pageCount !== null && ['COMPLETED', 'NEEDS_REVIEW'].includes(file.processingStatus);
  // An FIR, also one that is not on the printed form, is no bill. Nor is a file that nobody has judged yet.
  if (places || !readable || !on.includes('bill-fields') || !(await mayBeProof(file))) return { parts, report, bill: null };
  const stored = await storedPages(caseId, evidenceFileId);
  const reading = readDocument(stored);
  const pages = billPages(stored, reading).map((page) => ({ page: page.page, row: lastOf(rows, sourceKeyOf({ ...billSource(page), evidenceFileId })) }));
  const answers = pages.flatMap(({ page, row }) => (row?.result ? [{ page, result: row.result as unknown as BillResult }] : []));
  return {
    parts, report,
    bill: pages.length === 0 ? null : {
      pages: pages.map(({ page, row }) => ({ page, asked: askedOf(row), missing: (row?.result as unknown as BillResult | null | undefined)?.missing ?? [] })),
      fields: sideBySide(reading, answers).map(({ second, ...field }) => ({ ...field, second: second.map(({ page, quote, value, unit, agreement }) => ({ page, quote, value, agreement, ...(unit && { unit }) })) })),
    },
  };
}

export async function secondReaderStatus(): Promise<SecondReaderStatus> {
  const from = monthStart();
  const limit = monthlyLimit();
  const [{ nanoUsd, calls }, errors, { _sum }, approval] = await Promise.all([
    spentThisMonth(),
    prisma.secondReading.count({ where: { startedAt: { gte: from }, state: 'ERROR' } }),
    prisma.secondReading.aggregate({ where: { startedAt: { gte: from } }, _sum: { dropped: true } }),
    approvalNow(),
  ]);
  const recordedBy = approval && (await prisma.user.findUnique({ where: { id: approval.recordedById }, select: { name: true } }));
  return {
    provider: PROVIDER, model: env.CLAUDE_MODEL, keySet: Boolean(env.ANTHROPIC_API_KEY), sendsPictures: env.CLAUDE_SEND_PICTURES,
    highestClass: env.EXTERNAL_PROVIDER_ALLOWED_CLASSIFICATIONS,
    parts: SECOND_READER_FEATURES.map((part) => ({ part, refusal: wordsFor(refusedBySettings(part)) })),
    month: { from: from.toISOString(), spent: dollars(nanoUsd), limit: limit === null ? null : dollars(limit), calls, errors, dropped: _sum.dropped ?? 0 },
    approval: approval && {
      id: approval.id, provider: approval.provider, region: approval.region as Region, approvedBy: approval.approvedBy, reference: approval.reference,
      approvedOn: approval.approvedOn.toISOString().slice(0, 10), recordedAt: approval.recordedAt.toISOString(), recordedBy: recordedBy?.name ?? 'Unknown',
    },
  };
}

const wordsOf = (text: string): string[] => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
/** "Name and rank" as it was typed, against the account of the recorder. */
const names = (typed: string, { name, email }: { name: string; email: string }) => {
  const said = wordsOf(typed);
  const own = wordsOf(name);
  return typed.toLowerCase().includes(email.toLowerCase()) || (own.length > 0 && own.every((word) => said.includes(word)));
};

/** The newest letter counts. The one before it is kept, and marked as withdrawn. The recorder only writes down what somebody else approved. */
export async function recordApproval(officerId: string, { approvedOn, ...given }: { approvedBy: string; reference: string; approvedOn: string; region: Region }): Promise<string> {
  return prisma.$transaction(async (tx) => {
    const recorder = await tx.user.findUniqueOrThrow({ where: { id: officerId }, select: { name: true, email: true } });
    assertNotOwnWork(officerId, [names(given.approvedBy, recorder) ? officerId : null], 'You cannot approve this yourself. Give the name of the person of the agency who approved it in writing.');
    await assertMayStill(tx, officerId, 'system', 'config');
    await tx.secondReaderApproval.updateMany({ where: { withdrawnAt: null }, data: { withdrawnAt: new Date(), withdrawnById: officerId } });
    const { id } = await tx.secondReaderApproval.create({ data: { ...given, provider: PROVIDER, approvedOn: new Date(`${approvedOn}T00:00:00Z`), recordedById: officerId } });
    return id;
  });
}

/** Works at once: every call looks for the approval right before it is sent. */
export async function withdrawApproval(officerId: string): Promise<void> {
  const { count } = await prisma.secondReaderApproval.updateMany({ where: { withdrawnAt: null }, data: { withdrawnAt: new Date(), withdrawnById: officerId } });
  if (count === 0) throw AppError.conflict(409, 'There is no approval on record to withdraw.');
}
