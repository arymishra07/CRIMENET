/**
 * An officer does not agree with a result: their view and its basis are kept beside it, the result is worked out
 * again with that basis, and the answer is kept beside both. Where they still differ, a second officer looks.
 */
import { createHash } from 'node:crypto';
import { assertNotOwnWork } from '../auth/own-work.js';
import type { Prisma, SecondAnswer } from '../generated/prisma/client.js';
import prisma from '../lib/db.js';
import { CONTEST, CONTEST_METHOD, contestTopic, RECHECK_METHOD, recheckTopic, type ContestScope } from '../provenance/contests.js';
import type { ContestBody, ContestView } from '../provenance/contest.schemas.js';
import { loadCorrections } from '../provenance/corrections.js';
import { recordFailedRun, type NewObservation } from '../provenance/check-run.service.js';
import type { FindingView } from '../provenance/provenance.schemas.js';
import { getFinding } from '../provenance/provenance-view.service.js';
import { answerOnce } from '../provenance/second-review.service.js';
import type { SourcePlace } from '../provenance/source-locator.js';
import { AppError } from '../types/app-error.js';
import { authorityOf } from './authority.service.js';
import { checkCalculation } from './calculation.js';
import type { NamedPlace } from './correct-value.js';
import { answerCorrection, correctValue } from './correction.service.js';
import type { Rounding } from './document-reader.js';
import { NAMES } from './finding-help.js';
import { COMPARISON_METHOD, recordOn, runNow } from './finance-run.js';
import { INVOICE_TOTAL_RULE } from './invoice-total.rule.js';
import { decimalText } from './money.js';
import { openFile } from './paper.service.js';
import { recheck, RecheckBrokeOff, readOriginal, sumOf, type AppliedBasis, type FileCorrection, type OriginalFile, type RecheckInput } from './recheck.js';
import { requirementsOf } from './requirements.js';

type Basis = ContestBody['basis'];
/** Everything of the basis but what depends on the moment. */
const keyOf = ({ expected: _, claimId: __, ...basis }: Basis & { expected?: unknown; claimId?: unknown }) =>
  createHash('sha256').update(JSON.stringify(Object.entries(basis).sort(([a], [b]) => (a < b ? -1 : 1)))).digest('hex').slice(0, 32);

/** A file of the same case that was scanned and read. `openFile` refuses an FIR. */
async function otherFile(caseId: string, id: string, place: { page: number } | { row: number }, used: string[]): Promise<{ name: string }> {
  const { pageCount, detectedMimeType, processingStatus } = await openFile(caseId, id);
  const { originalFileName: name } = await prisma.evidenceFile.findUniqueOrThrow({ where: { id }, select: { originalFileName: true } });
  if (used.includes(id)) throw AppError.badRequest(400, 'The result rests on this file already. Name another one, or say which value in it was read wrongly.');
  if (!['COMPLETED', 'NEEDS_REVIEW'].includes(processingStatus)) throw AppError.conflict(409, 'This file has not been read completely yet. Wait for it, or have it read again.');
  const isPdf = detectedMimeType === 'application/pdf';
  if (isPdf !== 'page' in place) throw AppError.badRequest(400, isPdf ? 'Name the page of this file.' : 'Name the row of this file.');
  if ('page' in place && pageCount !== null && place.page > pageCount) throw AppError.badRequest(400, 'The file does not have this page.');
  return { name };
}

const placeOf = (basis: Basis): SourcePlace | null => {
  if (basis.kind === 'VALUE_READ_WRONG') return { kind: 'page', ...basis.place };
  if (basis.kind !== 'OTHER_FILE') return null;
  return 'page' in basis.place ? { kind: 'page', page: basis.place.page, rect: null } : { kind: 'row', row: basis.place.row, sheet: null, column: null };
};
const placeName = (place: { page: number } | { row: number }) => ('page' in place ? `page ${place.page}` : `row ${place.row}`);

/** Checks the basis before anything is kept, and says it in one line. */
async function inWords(basis: Basis, finding: FindingView, used: string[]): Promise<string> {
  switch (basis.kind) {
    case 'VALUE_READ_WRONG':
      if (!finding.sources.some(({ claim }) => claim?.id === basis.claimId)) throw AppError.badRequest(400, 'This value is not one the result rests on.');
      if (finding.basis === 'WITH_CORRECTION') throw AppError.conflict(409, 'Correct a value on the result as read. This one is worked out again from it.');
      return `${NAMES[basis.field]} was read wrongly. It says "${basis.value}", page ${basis.place.page}.`;
    case 'OTHER_FILE': {
      const { name } = await otherFile(finding.caseId, basis.evidenceFileId, basis.place, used);
      return `Another file shows it: ${name}, ${placeName(basis.place)}.`;
    }
    case 'RULE_DOES_NOT_FIT': {
      const requirement = requirementsOf(finding.ruleId).find(({ id }) => id === basis.requirement);
      if (!requirement) throw AppError.badRequest(400, 'Choose one of the requirements of this rule.');
      return `The rule does not fit: "${requirement.name}" does not hold.`;
    }
    case 'CALCULATION': {
      const done = checkCalculation(basis.calculation);
      if (!done.ok) throw AppError.badRequest(400, done.problem);
      return `By this calculation: ${basis.calculation}`;
    }
    case 'OUTSIDE_KNOWLEDGE':
      return `Known from outside the case: ${basis.statement} (${basis.how})`;
  }
}

/** Files of a result in the order its rule takes them. */
const filesOf = ({ run: { topic } }: FindingView) => topic.replace(/:corrected$/, '').split(':').slice(1);

async function originals(caseId: string, ids: string[]): Promise<OriginalFile[]> {
  const files = await prisma.evidenceFile.findMany({
    where: { caseId, id: { in: ids } }, select: { id: true, originalFileName: true, sha256Hash: true, detectedMimeType: true },
  });
  return ids.map((id) => files.find((file) => file.id === id)!).map(({ originalFileName: name, ...file }) => ({ ...file, name }));
}

async function applied(caseId: string, basis: Basis, correction: FileCorrection | null): Promise<AppliedBasis> {
  if (basis.kind === 'VALUE_READ_WRONG') return { kind: basis.kind, correction: correction!, typed: basis.value };
  if (basis.kind !== 'OTHER_FILE') return basis;
  const [file] = await originals(caseId, [basis.evidenceFileId]);
  return { kind: basis.kind, place: basis.place, file: await readOriginal(file!), authority: (await authorityOf(caseId, basis.evidenceFileId))?.state ?? null };
}

const asCorrection = ({ evidenceFileId, field, corrected, locator }: FindingView['corrections'][number]): FileCorrection =>
  ({ evidenceFileId, field, value: corrected, place: { page: (locator as NamedPlace).page, rect: (locator as NamedPlace).rect } });

/** Works it out again and keeps the answer, or keeps that it broke off. */
async function checkOnce(contest: ContestView, finding: FindingView, basis: Basis, officerId: string): Promise<void> {
  const { caseId, ruleId } = finding;
  const ids = filesOf(finding);
  const topic = recheckTopic(contest.id);
  const startedAt = new Date();
  const now = await runNow(caseId, topic);
  const run = { caseId, topic, method: RECHECK_METHOD, startedAt, startedById: officerId, evidenceVersionIds: [...ids, ...(basis.kind === 'OTHER_FILE' ? [basis.evidenceFileId] : [])] };
  const { rounding, roundingChosen } = finding.detail as { rounding: Rounding | null; roundingChosen?: Rounding | null };
  try {
    // Everything is fetched before the rule runs, and the rights of the file are asked for again.
    for (const id of run.evidenceVersionIds) await openFile(caseId, id);
    const files = [];
    for (const file of await originals(caseId, ids)) files.push(await readOriginal(file));
    const made = contest.basis.correctionId ? (await prisma.claim.findUniqueOrThrow({
      where: { id: contest.basis.correctionId }, select: { normalizedValue: true, scope: true, observations: { select: { observation: { select: { evidenceVersionId: true, place: true } } } } },
    })) : null;
    const seen = made?.observations[0]!.observation;
    const correction = made && basis.kind === 'VALUE_READ_WRONG'
      ? { evidenceFileId: seen!.evidenceVersionId, field: basis.field, value: made.normalizedValue!, place: basis.place } : null;
    const input: RecheckInput = {
      ruleId, first: finding.outcome, says: contest.says, files, corrections: finding.corrections.map(asCorrection), basis: await applied(caseId, basis, correction),
      authority: ruleId === INVOICE_TOTAL_RULE.id ? (await authorityOf(caseId, ids[1]!))?.state ?? null : null,
      rounding: (roundingChosen === undefined ? rounding : roundingChosen) ?? undefined,
    };
    const { files: used, operation, outcome, ...answer } = recheck(input);
    const observations: NewObservation[] = used.map((file) => {
      const { value, text, place } = sumOf(file);
      return { id: crypto.randomUUID(), evidenceVersionId: file.id, kind: 'read_again', rawValue: value === null ? null : text, normalizedValue: value === null ? null : decimalText(value), place };
    });
    const role = outcome === 'SUPPORTED' ? 'SUPPORTS' : outcome === 'CONTRADICTED' ? 'CONTRADICTS' : 'CONTEXT';
    const [subject, ...others] = observations;
    await recordOn(now, { ...run, ruleVersion: '1', basis: [contest.id, outcome, answer, observations.map(({ normalizedValue }) => normalizedValue)] }, {
      observations,
      findings: [{
        id: crypto.randomUUID(), ruleId, outcome, scope: finding.scope as Prisma.InputJsonObject,
        detail: JSON.parse(JSON.stringify({ rule: finding.detail.rule, operation, recheck: answer })),
        sources: [
          { role: 'SUBJECT', observationId: subject!.id }, ...(others.length ? others : [subject!]).map(({ id }) => ({ role, observationId: id }) as const),
          { role: 'CONTEXT', claimId: contest.id },
        ],
      }],
    });
  } catch (error) {
    // Two of the same at once: the other one has the answer.
    if (error instanceof AppError && error.statusCode === 409 && (await runNow(caseId, topic))) return;
    const why = error instanceof RecheckBrokeOff ? error.message : error instanceof AppError ? 'A file of this result can no longer be opened.' : 'The check broke off.';
    await recordFailedRun({ ...run, methodVersion: `1:${createHash('sha256').update(why).digest('hex').slice(0, 16)}` }, why);
  }
}

export async function contestResult(input: ContestBody & { findingId: string; officerId: string }): Promise<{ contest: ContestView; answeredBefore: boolean; caseId: string }> {
  const { findingId, officerId, says, reason, basis, expectedContests } = input;
  const startedAt = new Date();
  // The run on this topic is read first, so that a view given meanwhile makes this one start again.
  const found = await prisma.finding.findUnique({ where: { id: findingId }, select: { caseId: true } });
  if (!found) throw AppError.notFound(404, 'Finding not found');
  const { caseId } = found;
  const topic = contestTopic(findingId);
  const now = await runNow(caseId, topic);
  const finding = await getFinding(findingId, { unmasked: true });
  if (finding.run.method !== COMPARISON_METHOD || requirementsOf(finding.ruleId).length === 0) throw AppError.unprocessable(422, 'Only a comparison of sums can be contested here.');

  const key = keyOf(basis);
  const again = await earlier(caseId, topic, key);
  const answered = finding.contests.find((one) => one.id === again && one.recheck);
  if (answered) return { contest: answered, answeredBefore: true, caseId };
  if (finding.run.replaced || finding.sourcesReplaced) throw AppError.conflict(409, 'Something newer has taken the place of this result. Look at that one.');

  let contestId = again;
  if (!contestId) {
    if (finding.contests.length !== expectedContests) throw AppError.conflict(409, 'Another officer has contested this result in the meantime. Look at that first.');
    const isOpen = (outcome: string) => outcome !== 'SUPPORTED' && outcome !== 'CONTRADICTED';
    if (says === finding.outcome || (says === 'INCONCLUSIVE' && isOpen(finding.outcome))) throw AppError.badRequest(400, 'The result says this already. There is nothing to contest.');
    if (finding.correctionState && finding.correctionState !== 'COUNTS') throw AppError.conflict(409, 'This result rests on a correction that does not count yet. A second officer has to look at that first.');
    const used = filesOf(finding);
    const text = await inWords(basis, finding, used);
    const correction = basis.kind === 'VALUE_READ_WRONG' ? await correctionFor(finding, basis, reason, officerId) : null;
    const file = basis.kind === 'OTHER_FILE' ? basis.evidenceFileId : correction?.evidenceFileId ?? null;
    const observationId = crypto.randomUUID();
    contestId = crypto.randomUUID();
    const scope: ContestScope = { findingId, outcome: finding.outcome, key, reason, basis, text, correctionId: correction?.id ?? null, namesFile: file !== null };
    await recordOn(now, {
      caseId, topic, method: CONTEST_METHOD, ruleVersion: '1', basis: [key, says, reason, officerId], evidenceVersionIds: [...used, ...(file ? [file] : [])], startedAt, startedById: officerId,
    }, {
      observations: [{ id: observationId, evidenceVersionId: file ?? used[0]!, kind: CONTEST, rawValue: reason, normalizedValue: says, place: placeOf(basis) }],
      claims: [{ id: contestId, kind: CONTEST, scope: JSON.parse(JSON.stringify(scope)), normalizedValue: says, observationIds: [observationId] }],
    });
  }
  await checkOnce(await one(contestId), finding, basis, officerId);
  return { contest: await one(contestId), answeredBefore: false, caseId };
}

async function earlier(caseId: string, topic: string, key: string): Promise<string | null> {
  const claims = await prisma.claim.findMany({ where: { caseId, kind: CONTEST, run: { topic, status: 'COMPLETED' } }, select: { id: true, scope: true } });
  return claims.find(({ scope }) => (scope as unknown as ContestScope).key === key)?.id ?? null;
}

/** The correction behind this basis: one that stands with the same value, or a new one. */
async function correctionFor(finding: FindingView, basis: Extract<Basis, { kind: 'VALUE_READ_WRONG' }>, why: string, officerId: string): Promise<{ id: string; evidenceFileId: string }> {
  const { claimId, field, value, place, expected } = basis;
  const standing = expected && (await prisma.claim.findFirst({ where: { id: expected, caseId: finding.caseId }, select: { observations: { select: { observation: { select: { rawValue: true, evidenceVersionId: true, place: true } } } } } }));
  const seen = standing ? standing.observations[0]!.observation : null;
  if (seen && seen.rawValue === value && (seen.place as { page: number }).page === place.page) return { id: expected!, evidenceFileId: seen.evidenceVersionId };
  return (await correctValue({ claimId, field, value, place, expected, why, officerId })).correction;
}

async function one(id: string): Promise<ContestView> {
  const { scope } = await prisma.claim.findUniqueOrThrow({ where: { id }, select: { scope: true } });
  const { contests } = await getFinding((scope as unknown as ContestScope).findingId, { unmasked: true });
  return contests.find((contest) => contest.id === id)!;
}

export async function answerContest(input: { caseId: string; id: string; answer: SecondAnswer; reason: string; officerId: string }): Promise<ContestView> {
  const { caseId, id, officerId } = input;
  const claim = await prisma.claim.findFirst({ where: { id, caseId, kind: CONTEST }, select: { runId: true } });
  if (!claim) throw AppError.notFound(404, 'This was not found.');
  const contest = await one(id);
  const { correctionId } = contest.basis;
  const correction = correctionId ? (await loadCorrections(caseId)).get(correctionId) : undefined;
  // Whoever corrected the page the contest rests on would be judging that correction.
  assertNotOwnWork(officerId, [contest.by.id, correction?.by.id], 'Another officer has to look at this.');
  if (contest.secondOfficer !== 'WAITING') throw AppError.conflict(409, 'This does not wait for a second officer, or somebody has answered already.');
  // The same question: one answer settles both.
  if (correction?.secondOfficer === 'WAITING') await answerCorrection({ ...input, id: correction.id });
  else await answerOnce({ ...input, authorId: contest.by.id, target: { officerRunId: claim.runId }, resourceType: 'claim' });
  return one(id);
}
