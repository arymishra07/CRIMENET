/**
 * An officer corrects one value that was read from a paper, or takes a correction back. The reading is never
 * touched: the correction stands beside it, is compared with the page, and the checks that use the paper are run
 * once more as if it held.
 */
import { assertNotOwnWork } from '../auth/own-work.js';
import type { SecondAnswer } from '../generated/prisma/client.js';
import prisma from '../lib/db.js';
import { CORRECTION, CORRECTION_METHOD, correctionTopic, isCorrected, loadCorrections, WITHDRAWAL, type CorrectionScope } from '../provenance/corrections.js';
import type { CorrectionBody, CorrectionView } from '../provenance/correction.schemas.js';
import { answerOnce } from '../provenance/second-review.service.js';
import type { SourcePlace } from '../provenance/source-locator.js';
import { AppError } from '../types/app-error.js';
import { checkInvoiceTotal } from './comparison.service.js';
import { compareWithPage, readValue, sameValue } from './correct-value.js';
import { readTyped, type Rounding } from './document-reader.js';
import { recordOn, runNow } from './finance-run.js';
import { readPaper, totalKind } from './paper.service.js';

export interface CheckedAgain { checkedAgain: number; brokeOff: number }

const MEANWHILE = 'This value was corrected, or the file was read again, in the meantime. Look at it again before you correct it.';

async function correctionOf(caseId: string, id: string): Promise<CorrectionView> {
  const found = (await loadCorrections(caseId)).get(id);
  if (!found) throw AppError.notFound(404, 'This correction was not found.');
  return found;
}

/** Every comparison of totals that uses this file, first as read and then with the corrections that stand. */
async function checkAgain(caseId: string, evidenceFileId: string, officerId: string): Promise<CheckedAgain> {
  const runs = await prisma.checkRun.findMany({
    where: { caseId, status: 'COMPLETED', topic: { startsWith: 'invoice-total:', contains: evidenceFileId } },
    orderBy: [{ topic: 'asc' }, { version: 'desc' }], distinct: ['topic'], select: { topic: true, findings: { select: { detail: true } } },
  });
  const done = { checkedAgain: 0, brokeOff: 0 };
  for (const { topic, findings: [finding] } of runs) {
    const [, invoiceFileId, sourceFileId] = topic.split(':') as [string, string, string];
    if (isCorrected(topic) || ![invoiceFileId, sourceFileId].includes(evidenceFileId)) continue;
    const { rounding, roundingChosen } = finding!.detail as { rounding: Rounding | null; roundingChosen?: Rounding | null };
    try {
      await checkInvoiceTotal({ caseId, invoiceFileId, sourceFileId, officerId, rounding: (roundingChosen === undefined ? rounding : roundingChosen) ?? undefined });
      done.checkedAgain++;
    } catch (error) {
      // The correction is on record already. What broke off is shown with the results.
      if (!(error instanceof AppError)) throw error;
      done.brokeOff++;
    }
  }
  return done;
}

export async function correctValue(input: CorrectionBody & { claimId: string; officerId: string }): Promise<CheckedAgain & { correction: CorrectionView; caseId: string }> {
  const { claimId, field, value: typed, place, why, expected, officerId } = input;
  const claim = await prisma.claim.findUnique({ where: { id: claimId }, select: { caseId: true, runId: true, run: { select: { topic: true, method: true } } } });
  if (!claim) throw AppError.notFound(404, 'The value to correct was not found.');
  const { caseId, run: { topic: readTopic, method } } = claim;
  const evidenceFileId = readTopic.slice(readTopic.indexOf(':') + 1);
  if (method !== 'labelled-values') throw AppError.unprocessable(422, 'Only a value that was read from a paper can be corrected here.');

  const startedAt = new Date();
  const topic = correctionTopic(evidenceFileId, field);
  const now = await runNow(caseId, topic);
  const known = [...(await loadCorrections(caseId)).values()];
  const before = known.find((one) => one.evidenceFileId === evidenceFileId && one.field === field && (one.standing === 'STANDS' || one.standing === 'OUTDATED'));
  if ((before?.id ?? null) !== expected) throw AppError.conflict(409, MEANWHILE);
  const { reading, claims, pages } = await readPaper(caseId, evidenceFileId, officerId);
  if (claims[totalKind(reading)] !== claimId) throw AppError.conflict(409, MEANWHILE);

  const value = readTyped(field, typed);
  if (!value) throw AppError.badRequest(400, 'This cannot be read for certain. Write it as it stands on the page, for example 1,23,456.00 or 05/11/2026.');
  if (field === 'total' && value.unit && reading.currency && value.unit !== reading.currency) {
    throw AppError.badRequest(400, `The paper was read as ${reading.currency}. Correct the currency on its own.`);
  }
  const read = readValue(reading, field);
  if (sameValue(field, read, value.value)) throw AppError.badRequest(400, 'This is the value that was read. There is nothing to correct.');
  if (reading.pages.count !== null && place.page > reading.pages.count) throw AppError.badRequest(400, 'The file does not have this page.');

  const page = pages.find((one) => one.page === place.page) ?? null;
  const comparison = compareWithPage({ field, value: value.value, place }, page, reading.seen.filter((seen) => seen.field === field));
  const at: SourcePlace = {
    kind: 'page', ...place, ...(page && { pageWidth: page.width, pageHeight: page.height, rotation: page.rotation }), units: 'pt', origin: 'top-left',
  };
  const scope: CorrectionScope = { field, read, readRunId: claim.runId, readTopic, why, comparison };
  const [observationId, correctionId] = [crypto.randomUUID(), crypto.randomUUID()];
  await recordOn(now, {
    caseId, topic, method: CORRECTION_METHOD, ruleVersion: '1', basis: [claimId, typed, place, why, officerId, expected], evidenceVersionIds: [evidenceFileId], startedAt, startedById: officerId,
  }, {
    observations: [{ id: observationId, evidenceVersionId: evidenceFileId, kind: CORRECTION, rawValue: typed, normalizedValue: value.value, place: at }],
    claims: [{
      id: correctionId, kind: CORRECTION, scope: JSON.parse(JSON.stringify({ ...scope, corrects: claimId })), normalizedValue: value.value,
      unit: field === 'total' ? value.unit ?? reading.currency : null, observationIds: [observationId],
    }],
  });
  const done = await checkAgain(caseId, evidenceFileId, officerId);
  return { ...done, correction: await correctionOf(caseId, correctionId), caseId };
}

/** Taking back is the author's own. Everybody else can only refuse it as a second officer. */
export async function withdrawCorrection(input: { caseId: string; id: string; reason: string; officerId: string }): Promise<CheckedAgain & { correction: CorrectionView }> {
  const { caseId, id, reason, officerId } = input;
  const { evidenceFileId, field, by } = await correctionOf(caseId, id);
  const startedAt = new Date();
  const topic = correctionTopic(evidenceFileId, field);
  const now = await runNow(caseId, topic);
  // Read after the version it starts from, so that a newer correction is never the one taken back.
  const { standing } = await correctionOf(caseId, id);
  if (by.id !== officerId) throw AppError.forbidden(403, 'Only the officer who made this correction can take it back.');
  if (standing === 'WITHDRAWN' || standing === 'REPLACED') throw AppError.conflict(409, 'This correction was taken back or replaced already.');

  const observationId = crypto.randomUUID();
  await recordOn(now, {
    caseId, topic, method: CORRECTION_METHOD, ruleVersion: '1', basis: ['withdrawn', id, reason], evidenceVersionIds: [evidenceFileId], startedAt, startedById: officerId,
  }, {
    observations: [{ id: observationId, evidenceVersionId: evidenceFileId, kind: WITHDRAWAL, rawValue: reason, normalizedValue: null, place: null }],
    claims: [{ id: crypto.randomUUID(), kind: WITHDRAWAL, scope: { field, withdraws: id }, normalizedValue: null, observationIds: [observationId] }],
  });
  const done = await checkAgain(caseId, evidenceFileId, officerId);
  return { ...done, correction: await correctionOf(caseId, id) };
}

export async function answerCorrection(input: { caseId: string; id: string; answer: SecondAnswer; reason: string; officerId: string }): Promise<CheckedAgain & { correction: CorrectionView }> {
  const { caseId, id, officerId } = input;
  const { by, secondOfficer, evidenceFileId } = await correctionOf(caseId, id);
  assertNotOwnWork(officerId, [by.id], 'Another officer has to look at this correction.');
  if (secondOfficer !== 'WAITING') throw AppError.conflict(409, 'This correction does not wait for a second officer, or somebody has answered already.');
  const { runId } = await prisma.claim.findUniqueOrThrow({ where: { id }, select: { runId: true } });
  await answerOnce({ ...input, authorId: by.id, target: { officerRunId: runId }, resourceType: 'claim' });
  // A refused correction is no longer used: what rests on others beside it is worked out without it.
  const done = input.answer === 'REFUSED' ? await checkAgain(caseId, evidenceFileId, officerId) : { checkedAgain: 0, brokeOff: 0 };
  return { ...done, correction: await correctionOf(caseId, id) };
}
