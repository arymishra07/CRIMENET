/**
 * The second officer: an answer to a correction that the page does not bear out, or to a decision that goes against
 * a result. One answer each, by somebody else than the author. The database refuses the author too.
 */
import { logAuditAction } from '../audit/audit.service.js';
import { resolveCaseAccess, type CaseUser } from '../auth/case-access.service.js';
import { assertMayStill, assertNotOwnWork, isOwnWork } from '../auth/own-work.js';
import { hasPermission } from '../auth/policy/index.js';
import type { SecondAnswer } from '../generated/prisma/client.js';
import prisma from '../lib/db.js';
import { maskForCase } from '../sensitive/protected-text.js';
import { AppError } from '../types/app-error.js';
import type { CorrectionList } from './contest.schemas.js';
import { loadContests } from './contests.js';
import { isCorrected, loadCorrections } from './corrections.js';
import { currentRunIds, getFinding } from './provenance-view.service.js';

export async function answerOnce(input: {
  caseId: string; id: string; authorId: string; officerId: string; answer: SecondAnswer; reason: string;
  target: { officerRunId: string } | { reviewEventId: string }; resourceType: 'claim' | 'finding';
}): Promise<void> {
  const { caseId, id, authorId, officerId, answer, reason, target, resourceType } = input;
  assertNotOwnWork(officerId, [authorId]);
  await assertMayStill(prisma, officerId, 'case', 'update');
  const { count } = await prisma.secondReview.createMany({ data: [{ caseId, authorId, officerId, answer, reason, ...target }], skipDuplicates: true });
  if (count === 0) throw AppError.conflict(409, 'Another officer has answered in the meantime.');
  await logAuditAction({ userId: officerId, action: 'WRITE', caseId, resourceType, resourceId: id, metadata: { change: 'second-review', answer } });
}

export async function caseIdOfReview(id: string): Promise<string | undefined> {
  return (await prisma.reviewEvent.findUnique({ where: { id }, select: { caseId: true } }))?.caseId;
}

export async function answerDecision(input: { id: string; answer: SecondAnswer; reason: string; officerId: string }): Promise<{ caseId: string; findingId: string }> {
  const { id, officerId } = input;
  const review = await prisma.reviewEvent.findUnique({ where: { id }, select: { caseId: true, findingId: true, reviewerId: true } });
  if (!review?.findingId) throw AppError.notFound(404, 'This decision was not found.');
  const { caseId, findingId, reviewerId } = review;
  assertNotOwnWork(officerId, [reviewerId], 'Another officer has to look at this decision.');
  const decision = (await getFinding(findingId)).reviews.find((one) => one.id === id)!;
  if (decision.secondOfficer !== 'WAITING') {
    throw AppError.conflict(409, 'This decision does not wait for a second officer: it needs none, was answered, or was followed by something newer.');
  }
  await answerOnce({ ...input, id: findingId, caseId, authorId: reviewerId, target: { reviewEventId: id }, resourceType: 'finding' });
  return { caseId, findingId };
}

/** All corrections of a case, and everything in it that waits for a second officer, the oldest first. */
export async function listCorrections(caseId: string, user: CaseUser): Promise<CorrectionList> {
  const [corrections, unanswered, access] = await Promise.all([
    loadCorrections(caseId).then((found) => [...found.values()]),
    prisma.reviewEvent.findMany({
      where: { caseId, needsSecond: true, findingId: { not: null } }, orderBy: { createdAt: 'asc' }, select: { id: true, findingId: true, secondReviews: { select: { id: true } } },
    }),
    resolveCaseAccess(user, caseId, 'update'),
  ]);
  const mayReview = access.allowed && hasPermission(user.role, 'case', 'update');
  const mayAnswer = (...workers: Array<string | undefined>) => mayReview && !isOwnWork(user.id, workers);
  const waiting: CorrectionList['waiting'] = corrections.filter(({ secondOfficer }) => secondOfficer === 'WAITING')
    .map((correction) => ({ kind: 'CORRECTION', id: correction.id, by: correction.by, at: correction.at, reason: correction.why, mayAnswer: mayAnswer(correction.by.id), correction }));
  for (const { id, findingId, secondReviews } of unanswered) {
    if (secondReviews.length > 0) continue;
    const finding = await getFinding(findingId!);
    const review = finding.reviews.find((one) => one.id === id)!;
    if (review.secondOfficer !== 'WAITING') continue;
    waiting.push({
      kind: 'DECISION', id, by: review.reviewer, at: review.createdAt, reason: review.reason, mayAnswer: mayAnswer(review.reviewer.id),
      decision: { decision: review.decision, findingId: finding.id, outcome: finding.outcome, withCorrection: isCorrected(finding.run.topic), scope: finding.scope },
    });
  }
  for (const contest of await loadContests(caseId, new Map(corrections.map((one) => [one.id, one])), new Set(await currentRunIds(caseId)))) {
    // One that rests on a correction which waits itself is listed as that correction.
    if (contest.secondOfficer !== 'WAITING' || corrections.some(({ id, secondOfficer }) => id === contest.basis.correctionId && secondOfficer === 'WAITING')) continue;
    const basis = corrections.find(({ id }) => id === contest.basis.correctionId);
    waiting.push({ kind: 'CONTEST', id: contest.id, by: contest.by, at: contest.at, reason: contest.reason, mayAnswer: mayAnswer(contest.by.id, basis?.by.id), contest });
  }
  return maskForCase(caseId, { corrections, waiting: waiting.sort((a, b) => (a.at < b.at ? -1 : 1)), askedBy: user.id });
}
