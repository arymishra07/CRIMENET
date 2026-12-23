/**
 * An officer's decision on a claim, a finding or a proposed link. It is added beside the record; the
 * record itself, and every earlier decision, stays as it was.
 */
import { logAuditAction } from '../audit/audit.service.js';
import { assertMayStill, assertNotOwnWork } from '../auth/own-work.js';
import type { Prisma, ReviewDecision } from '../generated/prisma/client.js';
import { clashesOfFinding } from '../evidence/checks/file-checks.service.js';
import { requestGraphProjection } from '../graph/request-projection.js';
import prisma from '../lib/db.js';
import { REFERENCE_METHOD } from '../references/reference.service.js';
import { AppError } from '../types/app-error.js';
import { CONTEST_METHOD, RECHECK_METHOD } from './contests.js';
import { CORRECTION_METHOD, goesAgainst, isCorrected, loadCorrections, stateOf } from './corrections.js';
import { assertMayBeAccepted } from './fir-as-source.js';

export type ReviewTarget = 'claim' | 'finding' | 'relationship';

const COLUMN = { claim: 'claimId', finding: 'findingId', relationship: 'relationshipId' } as const;
const RUN = { caseId: true, run: { select: { topic: true, version: true, method: true } } } as const;

function findTarget(target: ReviewTarget, id: string) {
  if (target === 'claim') return prisma.claim.findUnique({ where: { id }, select: RUN });
  if (target === 'finding') return prisma.finding.findUnique({ where: { id }, select: RUN });
  return prisma.sourceRelationship.findUnique({ where: { id }, select: RUN });
}

/** The case a record is stored under, for `requirePermission`. Unknown record: no case, refused. */
export async function caseIdOf(target: ReviewTarget, id: string): Promise<string | undefined> {
  return (await findTarget(target, id))?.caseId;
}

/** Whether the decision goes against the result and has to wait for a second officer. */
async function needsSecond(id: string, caseId: string, topic: string, decision: ReviewDecision): Promise<boolean> {
  const { outcome, sources } = await prisma.finding.findUniqueOrThrow({ where: { id }, select: { outcome: true, sources: { select: { claimId: true } } } });
  if (!isCorrected(topic)) return goesAgainst(decision, outcome, null);
  const corrections = await loadCorrections(caseId);
  const state = stateOf(sources.flatMap(({ claimId }) => corrections.get(claimId ?? '') ?? []));
  if (state === 'NO_LONGER') throw AppError.conflict(409, 'The correction this result rests on was taken back or replaced. Decide on the result that counts now.');
  if (state === 'REFUSED' && decision === 'ACCEPTED') throw AppError.conflict(409, 'A second officer refused the correction this result rests on. It cannot be accepted.');
  return goesAgainst(decision, outcome, state);
}

/** What the officer has to have in view before accepting: every point on which another check says something else. */
async function clashesInView(caseId: string, id: string, seen: string[]): Promise<Array<{ key: string; question: string }>> {
  const clashes = await clashesOfFinding(caseId, id);
  const missed = clashes.filter(({ key }) => !seen.includes(key));
  if (missed.length > 0) {
    throw AppError.conflict(409, `Another check says something else than this result: ${[...new Set(missed.map(({ question }) => question))].join(' ')} Read both answers first, and say in your reason why you accept the result.`);
  }
  return clashes;
}

/**
 * The officers on whose word the result rests: an answer of an agency they typed in, or a correction they made. Not a
 * correction the server found on the page as well, which needs no second officer.
 */
async function statedBy(caseId: string, findingId: string): Promise<Array<string | null>> {
  const [stated, corrections] = await Promise.all([
    prisma.claim.findMany({
      where: { usedIn: { some: { findingId } }, run: { method: { in: [CORRECTION_METHOD, REFERENCE_METHOD] } } }, select: { id: true, run: { select: { startedById: true } } },
    }),
    loadCorrections(caseId),
  ]);
  return stated.filter(({ id }) => corrections.get(id)?.secondOfficer !== 'NOT_NEEDED').map(({ run }) => run.startedById);
}

export async function recordReview(input: {
  target: ReviewTarget;
  id: string;
  reviewerId: string;
  decision: ReviewDecision;
  reason: string;
  /** How many decisions the officer had read. Another one since then has to be read first. */
  expectedReviews: number;
  /** Keys of the clashes the officer was shown. */
  clashesSeen?: string[];
}): Promise<{ id: string; sequence: number }> {
  const { target, id, reviewerId, decision, reason, expectedReviews } = input;
  const record = await findTarget(target, id);
  if (!record) throw AppError.notFound(404, 'The record to review was not found.');
  const { caseId, run } = record;

  // A link is proposed once and outlives the run that proposed it.
  if (target !== 'relationship') {
    const newer = await prisma.checkRun.findFirst({
      where: { caseId, topic: run.topic, status: 'COMPLETED', version: { gt: run.version! } },
      select: { id: true },
    });
    if (newer) throw AppError.conflict(409, 'A newer check has replaced this one. Decide on the newer one.');
  }

  if (target === 'claim' && (run.method === CORRECTION_METHOD || run.method === CONTEST_METHOD)) throw AppError.conflict(409, 'What an officer states is confirmed or refused by a second officer. It is not decided on here.');
  if (target === 'finding' && run.method === RECHECK_METHOD) throw AppError.conflict(409, 'This is the answer to an officer who contested a result. Decide on that result.');
  const waits = target === 'finding' && await needsSecond(id, caseId, run.topic, decision);
  if (decision === 'ACCEPTED') await assertMayBeAccepted(target, id);
  const clashes = decision === 'ACCEPTED' && target === 'finding' ? await clashesInView(caseId, id, input.clashesSeen ?? []) : [];
  // One that waits for a second officer is not in force by this word alone. Any other is, against what another check says.
  if (clashes.length > 0 && !waits) {
    assertNotOwnWork(reviewerId, await statedBy(caseId, id), 'This result rests on what you stated yourself, and another check says something else. Another officer has to accept it.');
    await assertMayStill(prisma, reviewerId, 'case', 'update');
  }

  const column = COLUMN[target];
  const review = { id: crypto.randomUUID(), sequence: expectedReviews + 1 };
  const already = await prisma.reviewEvent.count({ where: { [column]: id } });
  const write = async (db: Prisma.TransactionClient) => {
    const { count } = await db.reviewEvent.createMany({
      data: [{ ...review, caseId, [column]: id, decision, reason, reviewerId, ...(waits && { needsSecond: true }), ...(clashes.length > 0 && { clashesSeen: clashes }) }],
      skipDuplicates: true,
    });
    // The graph shows accepted links, so the decision and the request to redraw it are kept together.
    if (count > 0 && target === 'relationship') await requestGraphProjection([caseId], db);
    return count;
  };
  const written = already !== expectedReviews ? 0 : await (target === 'relationship' ? prisma.$transaction(write) : write(prisma));
  if (written === 0) {
    throw AppError.conflict(409, 'Another decision was recorded in the meantime. Read it before you decide.');
  }

  await logAuditAction({
    userId: reviewerId,
    action: 'WRITE',
    caseId,
    resourceType: target,
    resourceId: id,
    metadata: { change: 'review', decision, sequence: review.sequence, reviewEventId: review.id, ...(waits && { waitsForSecondOfficer: true }), ...(clashes.length > 0 && { clashesSeen: clashes.map(({ key }) => key) }) },
  });
  return review;
}
