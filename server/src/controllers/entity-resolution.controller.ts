import { logger } from '../utils/logger.js';
import type { Request, Response } from 'express';
import { AppResponse } from '../types/app-response.js';
import { AppError } from '../types/app-error.js';
import prisma from '../lib/db.js';
import { buildCaseScope } from '../auth/case-access.service.js';
import { authoriseCase } from '../auth/case-guard.js';
import { assertMayStill, assertNotOwnWork } from '../auth/own-work.js';
import { sessionUser, type SessionUser } from '../auth/session-user.js';
import { anchorOnLedger } from '../ledger/ledger-client.service.js';
import { notToBeNamed, readableCaseIds, REDACTED } from '../people/people.access.js';
import { casesHoldingPerson, mergePeople, moveRecordSchema, toSnapshot, unmergePeople } from '../entity-resolution/merge.service.js';
import { shownNames } from '../sensitive/shown-names.js';
import { z } from 'zod';
import { requestGraphProjection } from '../graph/request-projection.js';
import { logAuditAction } from '../audit/audit.service.js';
import { refusedBefore } from '../entity-resolution/decided-pairs.js';
import { oldNameLinks } from '../entity-resolution/old-links.service.js';
import { SCORE_BASIS } from '../entity-resolution/resolution-confidence.js';
import crypto from 'node:crypto';

const BULK_LIMIT = 100;
const bulkSchema = z.object({
  ids: z.array(z.string().min(1)).min(1).max(BULK_LIMIT),
  reason: z.string().max(500).optional(),
});

const reasonSchema = z.object({ reason: z.string().trim().min(1).max(500) });

function reasonFrom(req: Request): string {
  const parsed = reasonSchema.safeParse(req.body);
  if (!parsed.success) throw AppError.badRequest(400, 'Give a reason for this decision, up to 500 characters');
  return parsed.data.reason;
}

/** Written for each decision on an identity link, with the officer's own reason. */
const auditDecision = (user: SessionUser, resourceId: string, caseId: string | null | undefined, metadata: Record<string, unknown>) =>
  logAuditAction({ userId: user.id, action: 'WRITE', resourceType: 'entity-resolution', resourceId, caseId: caseId ?? undefined, metadata });

type PersonFields = { id: string; isMinor: boolean };

type Pair = [PersonFields | null, PersonFields | null];

/**
 * The people of these pairs who are not named: whoever is protected, by their own record or by a marking in any case,
 * and the other side of the pair as well, because it is there for having nearly the same name.
 */
async function protectedIds(req: Request, pairs: Pair[]): Promise<Set<string>> {
  const shown = await shownNames(req);
  const present = pairs.flat().filter((p): p is PersonFields => !!p);
  const marked = await notToBeNamed(present.map((p) => p.id));
  const hidden = new Set(present.filter((p) => (p.isMinor || marked.has(p.id)) && !shown.includes(p.id) && !shown.includes(marked.get(p.id) ?? p.id)).map((p) => p.id));
  return new Set(pairs.filter((pair) => pair.some((p) => p && hidden.has(p.id))).flatMap((pair) => pair.flatMap((p) => (p ? [p.id] : []))));
}

/** Everything that names a protected person is withheld. Unmasking happens on the profile, with a reason. */
function withhold<T extends PersonFields>(person: T | null, hidden: Set<string>) {
  if (!person || !hidden.has(person.id)) return person;
  return {
    ...person,
    fullName: REDACTED,
    aliases: [],
    dateOfBirth: null,
    photoR2Key: null,
    nameNormalized: null,
    phoneticKeyLat: null,
    phoneticKeyIndic: null,
    // Their numbers, accounts, plates and faces identify them as surely as the name does.
    ...('ownershipClaims' in person ? { ownershipClaims: [] } : {}),
    ...('faceEmbeddings' in person ? { faceEmbeddings: [] } : {}),
    isRedacted: true,
  };
}

async function authoriseEveryCase(user: SessionUser, caseIds: string[], action: string): Promise<void> {
  for (const caseId of caseIds) await authoriseCase(user, caseId, action);
}

export async function listCandidates(req: Request, res: Response): Promise<void> {
  const status = typeof req.query.status === 'string' ? req.query.status : 'PENDING';
  const page = Math.max(1, parseInt(req.query.page as string || '1', 10));
  const limit = Math.min(100, Math.max(1, parseInt(req.query.limit as string || '20', 10)));
  const user = sessionUser(req);
  const caseScope = await buildCaseScope(user) as any;

  const caseId = typeof req.query.caseId === 'string' ? req.query.caseId : undefined;
  const where: any = { status, case: caseScope, ...(caseId ? { caseId } : {}) };

  const [total, candidates] = await Promise.all([
    prisma.entityResolutionCandidate.count({ where }),
    prisma.entityResolutionCandidate.findMany({
      where,
      include: {
        sourcePerson: true,
        candidatePerson: true,
      },
      // The likeliest first; the id keeps pages apart when scores are equal.
      orderBy: [{ confidenceScore: 'desc' }, { createdAt: 'desc' }, { id: 'asc' }],
      skip: (page - 1) * limit,
      take: limit
    })
  ]);

  const hidden = await protectedIds(req, candidates.map((c): Pair => [c.sourcePerson, c.candidatePerson]));
  const shown = candidates.map((c) => ({
    ...c,
    sourcePerson: withhold(c.sourcePerson, hidden),
    candidatePerson: withhold(c.candidatePerson, hidden),
    // The explanation quotes the names that matched.
    explanation: hidden.has(c.sourcePersonId ?? '') || hidden.has(c.candidatePersonId) ? null : c.explanation,
  }));

  AppResponse.ok(res, 'Candidates fetched', { total, page, limit, scoreBasis: SCORE_BASIS, candidates: shown });
}

export async function getCandidate(req: Request, res: Response): Promise<void> {
  const id = req.params.id as string;
  const user = sessionUser(req);
  const side = {
    include: {
      caseLinks: { select: { caseId: true } },
      faceEmbeddings: { include: { evidenceFile: { select: { caseId: true } } } },
      ownershipClaims: {
        include: { phone: true, vehicle: true, bankAccount: true, sourceEvidence: { select: { caseId: true } } },
      },
    },
  } as const;
  const candidate = await prisma.entityResolutionCandidate.findUnique({
    where: { id },
    include: { sourcePerson: side, candidatePerson: side },
  });
  if (!candidate?.caseId) throw AppError.notFound(404, 'Candidate not found');
  await authoriseCase(user, candidate.caseId, 'read');

  const people = [candidate.sourcePerson, candidate.candidatePerson].filter((p) => !!p);
  const readable = await readableCaseIds(
    await buildCaseScope(user),
    people.flatMap((person) => [
      ...person.caseLinks.map((link) => link.caseId),
      ...person.faceEmbeddings.map((face) => face.evidenceFile.caseId),
      ...person.ownershipClaims.flatMap((claim) => (claim.sourceEvidence ? [claim.sourceEvidence.caseId] : [])),
    ]),
  );
  const visible = (person: (typeof people)[number] | null) => {
    if (!person) return null;
    // A claim with no source evidence cannot be tied to a narrower set than all of the person's cases.
    const readsEveryCase = person.caseLinks.every((link) => readable.has(link.caseId));
    return {
      ...person,
      caseLinks: person.caseLinks.filter((link) => readable.has(link.caseId)),
      faceEmbeddings: person.faceEmbeddings.filter((face) => readable.has(face.evidenceFile.caseId)),
      ownershipClaims: person.ownershipClaims.filter((claim) =>
        claim.sourceEvidence ? readable.has(claim.sourceEvidence.caseId) : readsEveryCase,
      ),
    };
  };

  const hidden = await protectedIds(req, [[candidate.sourcePerson, candidate.candidatePerson]]);
  AppResponse.ok(res, 'Candidate retrieved', {
    ...candidate,
    scoreBasis: SCORE_BASIS,
    sourcePerson: withhold(visible(candidate.sourcePerson), hidden),
    candidatePerson: withhold(visible(candidate.candidatePerson), hidden),
    explanation:
      hidden.has(candidate.sourcePersonId ?? '') || hidden.has(candidate.candidatePersonId)
        ? null
        : candidate.explanation,
  });
}

export async function confirmCandidate(req: Request, res: Response): Promise<void> {
  const id = req.params.id as string;
  const user = sessionUser(req);

  const candidate = await prisma.entityResolutionCandidate.findUnique({ where: { id } });
  if (!candidate) throw AppError.notFound(404, 'Candidate not found');
  if (candidate.status !== 'PENDING') throw AppError.badRequest(400, `Candidate is already ${candidate.status}`);
  if (!candidate.sourcePersonId) throw AppError.badRequest(400, 'Candidate has no source person');

  const sourceId = candidate.sourcePersonId;
  const targetId = candidate.candidatePersonId;
  // The merge rewrites the source's records in every case that holds them, not only this one.
  await authoriseEveryCase(user, await casesHoldingPerson(prisma, sourceId), 'decide');
  const decisionReason = reasonFrom(req);

  const result = await prisma.$transaction(async (tx) => {
    const updateRes = await tx.entityResolutionCandidate.updateMany({
      where: { id, status: 'PENDING' },
      data: { status: 'CONFIRMED', reviewedById: user.id, reviewedAt: new Date(), decisionReason },
    });
    if (updateRes.count !== 1) throw AppError.conflict(409, 'Candidate was updated concurrently');

    if (await refusedBefore(tx, sourceId, targetId, id)) {
      throw AppError.conflict(409, 'An officer has already decided these are not the same person');
    }
    const moved = await mergePeople(tx, sourceId, targetId, id);

    const mergeRecord = await tx.personMerge.create({
      data: { sourceId, targetId, mergedById: user.id, reason: decisionReason, sourceSnapshot: toSnapshot(moved) },
    });
    await tx.outboxEvent.create({
      data: { topic: 'person.merged', payload: { mergeId: mergeRecord.id, sourceId, targetId } },
    });
    await requestGraphProjection(await casesHoldingPerson(tx, targetId), tx);
    return mergeRecord;
  });

  await auditDecision(user, id, candidate.caseId, { decision: 'LINK', mergeId: result.id, sourceId, targetId, reason: decisionReason });

  const payloadHash = crypto.createHash('sha256').update(JSON.stringify({
    action: 'CONFIRM_CANDIDATE',
    candidateId: id,
    sourceId,
    targetId,
    reason: decisionReason
  })).digest('hex');

  await anchorOnLedger({
    type: 'EVIDENCE_HASH',
    resourceType: 'EntityResolutionCandidate',
    resourceId: id,
    payloadHash
  }).catch(err => logger.error(err, '[ledger] Failed to anchor ER decision'));

  AppResponse.ok(res, 'Candidate confirmed and merged', { mergeId: result.id });
}

export async function rejectCandidate(req: Request, res: Response): Promise<void> {
  const id = req.params.id as string;
  const user = sessionUser(req);
  const decisionReason = reasonFrom(req);

  const updateRes = await prisma.entityResolutionCandidate.updateMany({
    where: { id, status: 'PENDING' },
    data: {
      status: 'REJECTED',
      reviewedById: user.id,
      reviewedAt: new Date(),
      decisionReason
    }
  });

  if (updateRes.count !== 1) {
    throw AppError.conflict(409, 'Candidate not found or already processed');
  }

  const refused = await prisma.entityResolutionCandidate.findUnique({ where: { id }, select: { caseId: true } });
  await auditDecision(user, id, refused?.caseId, { decision: 'REFUSE_LINK', reason: decisionReason });

  const payloadHash = crypto.createHash('sha256').update(JSON.stringify({
    action: 'REJECT_CANDIDATE',
    candidateId: id,
    reason: decisionReason
  })).digest('hex');

  await anchorOnLedger({
    type: 'EVIDENCE_HASH',
    resourceType: 'EntityResolutionCandidate',
    resourceId: id,
    payloadHash
  }).catch(err => logger.error(err, '[ledger] Failed to anchor ER decision'));

  AppResponse.ok(res, 'Candidate rejected', null);
}

export async function bulkReject(req: Request, res: Response): Promise<void> {
  const parsed = bulkSchema.safeParse(req.body);
  if (!parsed.success) throw AppError.badRequest(400, `Send between 1 and ${BULK_LIMIT} candidate ids`);
  const { reason } = parsed.data;
  const ids = [...new Set(parsed.data.ids)];
  const user = sessionUser(req);

  const candidates = await prisma.entityResolutionCandidate.findMany({
    where: { id: { in: ids } },
    select: { id: true, caseId: true },
  });
  const caseIds = candidates.flatMap((c) => (c.caseId ? [c.caseId] : []));
  if (caseIds.length !== ids.length) throw AppError.notFound(404, 'Candidate not found');
  await authoriseEveryCase(user, [...new Set(caseIds)], 'decide');

  const updateRes = await prisma.entityResolutionCandidate.updateMany({
    where: { id: { in: ids }, status: 'PENDING' },
    data: {
      status: 'REJECTED',
      reviewedById: user.id,
      reviewedAt: new Date(),
      decisionReason: reason || 'Bulk rejected'
    }
  });

  AppResponse.ok(res, `Bulk rejected ${updateRes.count} candidates`, { count: updateRes.count });
}

export async function undoMerge(req: Request, res: Response): Promise<void> {
  const mergeId = req.params.id as string;
  const user = sessionUser(req);

  const merge = await prisma.personMerge.findUnique({ where: { id: mergeId } });
  if (!merge) throw AppError.notFound(404, 'Merge not found');
  if (merge.undoneAt) throw AppError.badRequest(400, 'Merge already undone');

  const snapshot = z.object({ moved: moveRecordSchema }).safeParse(merge.sourceSnapshot);
  if (!snapshot.success) {
    throw AppError.conflict(409, 'This merge did not record what it moved, so it cannot be undone automatically');
  }
  const { moved } = snapshot.data;

  // Undo moves records in the same cases the merge did.
  const moveScope = await prisma.personCase.findMany({
    where: { id: { in: [...moved.caseLinks, ...moved.droppedCaseLinks.map((d) => d.keptId)] } },
    select: { caseId: true },
  });
  const caseIds = [...new Set(moveScope.map((link) => link.caseId))];
  if (caseIds.length === 0) caseIds.push(...(await casesHoldingPerson(prisma, merge.targetId)));
  if (caseIds.length === 0) throw AppError.forbidden(403, 'No case ties this merge to you');
  await authoriseEveryCase(user, caseIds, 'unmerge');
  assertNotOwnWork(user.id, [merge.mergedById], 'You joined these two people, so somebody else has to undo it.');
  const reason = reasonFrom(req);

  await prisma.$transaction(async (tx) => {
    const claimed = await tx.personMerge.updateMany({
      where: { id: mergeId, undoneAt: null },
      data: { undoneAt: new Date() },
    });
    if (claimed.count !== 1) throw AppError.conflict(409, 'Merge already undone');
    await assertMayStill(tx, user.id, 'entityResolution', 'unmerge');

    await unmergePeople(tx, merge.sourceId, merge.targetId, moved);
    await tx.outboxEvent.create({
      data: { topic: 'person.unmerged', payload: { mergeId, sourceId: merge.sourceId, targetId: merge.targetId } },
    });
    const restored = await Promise.all([merge.sourceId, merge.targetId].map((id) => casesHoldingPerson(tx, id)));
    await requestGraphProjection(restored.flat(), tx);
  });

  await auditDecision(user, mergeId, caseIds[0], {
    decision: 'UNDO', sourceId: merge.sourceId, targetId: merge.targetId, caseIds, reason,
  });

  AppResponse.ok(res, 'Merge undone', null);
}

/** Records of one case that were joined on a name alone and should be checked. */
export async function listOldNameLinks(req: Request, res: Response): Promise<void> {
  const caseId = req.params.caseId as string;
  await authoriseCase(sessionUser(req), caseId, 'read');
  AppResponse.ok(res, 'Old name links fetched', { links: await oldNameLinks(caseId) });
}
