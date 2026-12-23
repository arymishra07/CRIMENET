/**
 * The faces found in one case's photographs, and the officer's decision about each. Nothing is
 * attributed to a person until somebody with the right to decide says so.
 */
import prisma from '../lib/db.js';
import { audit } from '../audit/audit.service.js';
import { AppError } from '../types/app-error.js';
import { logger } from '../utils/logger.js';
import { syncPersonNode } from '../graph/writer/person.writer.js';
import { notToBeNamed } from '../people/people.access.js';
import { hideInAnswer } from '../sensitive/protected-text.js';
import { fetchFaceVector } from '../vector-search/face-vector.service.js';
import { matchFace, type FaceCandidate } from './face-match.service.js';
import { assertMayStill, assertNotOwnWork, isOwnWork } from '../auth/own-work.js';
import { leadsStation, type Role } from '../auth/policy/index.js';

export interface FaceReviewer {
  id: string;
  role: Role;
  policeStationId?: string | null;
}

/**
 * A supervisor or station head confirms the work of others: not a face from a photo they handed in themselves, nor one
 * they have decided about before. For the investigator on the case this is the first decision, not an approval.
 */
const workersOn = (user: FaceReviewer, face: { reviewedById: string | null; evidenceFile: { uploadedById: string | null } }) =>
  (leadsStation(user.role) ? [face.evidenceFile.uploadedById, face.reviewedById] : []);

/** How many people a face is offered as. */
const SHOWN = 3;

/** Faces in one answer. Those that wait for a decision come first, so deciding brings the next ones. */
const MOST_FACES = 100;

/** `null` when the face has no stored measurements yet, so nothing can be compared. */
async function suggestionsFor(faceId: string, user: FaceReviewer): Promise<FaceCandidate[] | null> {
  // Without a station the search would have no boundary.
  if (!user.policeStationId) return [];
  const vector = await fetchFaceVector(faceId);
  if (!vector) return null;
  return matchFace(vector, user.role, user.policeStationId, faceId);
}

export async function listCaseFaces(user: FaceReviewer, caseId: string) {
  const faces = await prisma.faceEmbedding.findMany({
    where: { evidenceFile: { caseId }, status: { not: 'REJECTED' } },
    select: {
      id: true,
      status: true,
      personId: true,
      qualityScore: true,
      createdAt: true,
      reviewedAt: true,
      reviewedById: true,
      evidenceFile: { select: { id: true, originalFileName: true, uploadedById: true } },
      person: { select: { id: true, fullName: true, isMinor: true } },
    },
    orderBy: [{ status: 'asc' }, { createdAt: 'asc' }],
    take: MOST_FACES,
  });
  // Shown in the order they were found: a face must not jump away when it is decided about.
  faces.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());

  const record = (outcome: 'SUCCESS' | 'ERROR', matches: Array<{ faceId: string; personId: string; score: number }>) =>
    audit.record({
      action: 'FACE_MATCH_QUERY',
      actorType: 'USER',
      outcome,
      userId: user.id,
      caseId,
      resourceType: 'CASE',
      resourceId: caseId,
      metadata: { faces: faces.length, matches },
    });

  const rows: Array<{ face: (typeof faces)[number]; found: FaceCandidate[] | null }> = [];
  try {
    for (const face of faces) {
      const found = face.status === 'PENDING' ? await suggestionsFor(face.id, user) : [];
      rows.push({ face, found: found && found.slice(0, SHOWN) });
    }
  } catch (error) {
    await record('ERROR', []);
    throw error;
  }
  // Comparing faces is a biometric search: recorded, with what it found, before anyone sees the answer.
  await record(
    'SUCCESS',
    rows.flatMap(({ face, found }) => (found ?? []).map((c) => ({ faceId: face.id, personId: c.person.id, score: c.score }))),
  );

  const suggested = rows.flatMap((row) => row.found?.map((c) => c.person.id) ?? []);
  const inCase = new Set(
    (
      await prisma.personCase.findMany({
        where: { caseId, personId: { in: suggested } },
        select: { personId: true },
      })
    ).map((link) => link.personId),
  );
  const sensitive = await notToBeNamed(faces.flatMap((face) => (face.personId ? [face.personId] : [])));

  // The name of a file can hold a protected name too.
  return hideInAnswer(caseId, rows.map(({ face, found }) => ({
    id: face.id,
    status: face.status,
    qualityScore: face.qualityScore,
    foundAt: face.createdAt,
    decidedAt: face.reviewedAt,
    evidence: { id: face.evidenceFile.id, originalFileName: face.evidenceFile.originalFileName },
    mayConfirm: !isOwnWork(user.id, workersOn(user, face)),
    person:
      face.status === 'CONFIRMED' && face.person
        ? {
            id: face.person.id,
            fullName: face.person.isMinor || sensitive.has(face.person.id) ? null : face.person.fullName,
          }
        : null,
    comparable: found !== null,
    suggestions: (found ?? []).map((c) => ({
      personId: c.person.id,
      fullName: c.person.fullName,
      similarity: Math.round(c.score * 100) / 100,
      inThisCase: inCase.has(c.person.id),
    })),
  })));
}

async function findFace(user: FaceReviewer, faceId: string) {
  const face = await prisma.faceEmbedding.findUnique({
    where: { id: faceId },
    select: {
      id: true,
      status: true,
      personId: true,
      policeStationId: true,
      reviewedById: true,
      evidenceFile: { select: { caseId: true, uploadedById: true } },
    },
  });
  if (!face) throw AppError.notFound(404, 'That face was not found.');
  if (!leadsStation(user.role) && face.policeStationId !== user.policeStationId) {
    throw AppError.forbidden(403, 'This face belongs to another police station.');
  }
  return face;
}

/** Written before the decision is saved: if it cannot be recorded, nothing changes. */
async function recordDecision(
  action: 'FACE_MATCH_CONFIRM' | 'FACE_MATCH_REJECT',
  user: FaceReviewer,
  face: { id: string; evidenceFile: { caseId: string } },
  personId: string | null,
) {
  await audit.record({
    action,
    actorType: 'USER',
    outcome: 'SUCCESS',
    userId: user.id,
    caseId: face.evidenceFile.caseId,
    resourceType: 'FACE',
    resourceId: face.id,
    metadata: { personId },
  });
}

/** The officer says this face is this person: a suggestion accepted, or a name they chose. */
export async function confirmFace(user: FaceReviewer, faceId: string, personId: string): Promise<void> {
  const face = await findFace(user, faceId);
  if (face.status !== 'PENDING') {
    throw AppError.badRequest(400, `This face is already ${face.status.toLowerCase()}.`);
  }
  assertNotOwnWork(user.id, workersOn(user, face), 'You handed in this photo or have decided about this face before, so somebody else has to confirm it.');

  const person = await prisma.person.findUnique({
    where: { id: personId },
    select: { id: true, fullName: true, aliases: true, isMinor: true, status: true, updatedAt: true, mergedIntoId: true },
  });
  if (!person || person.mergedIntoId) throw AppError.notFound(404, 'That person was not found.');

  // A name may come from this case's people or from the suggestions, never from anywhere else.
  const linked = await prisma.personCase.count({ where: { personId, caseId: face.evidenceFile.caseId } });
  if (linked === 0) {
    const found = await suggestionsFor(faceId, user);
    if (!found?.some((c) => c.person.id === personId)) {
      throw AppError.forbidden(403, 'Add this person to the case first.');
    }
  }

  await recordDecision('FACE_MATCH_CONFIRM', user, face, personId);
  await prisma.$transaction(async (tx) => {
    await assertMayStill(tx, user.id, 'face', 'decide');
    const changed = await tx.faceEmbedding.updateMany({
      // Decided by the same officer in another window in between: not theirs to confirm any more.
      where: { id: faceId, status: 'PENDING', reviewedById: face.reviewedById },
      data: {
        personId,
        status: 'CONFIRMED',
        identitySource: 'CONFIRMED',
        reviewedById: user.id,
        reviewedAt: new Date(),
        decisionReason: 'VISUAL_MATCH',
      },
    });
    if (changed.count === 0) throw AppError.conflict(409, 'Somebody else has just decided this face.');
    await tx.rejectedFacePair.deleteMany({ where: { faceId, personId } });
  });

  void syncPersonNode({
    id: person.id,
    fullName: person.fullName,
    aliases: person.aliases,
    isMinor: person.isMinor,
    status: person.status,
    updatedAt: person.updatedAt,
  }).catch((err) => logger.error(err, '[graph] syncPersonNode failed after face confirm'));
}

/**
 * With a person: "this is not them". The face stays open for another name, and that person is never
 * suggested for it again. Without one: the face is set aside (not a face, or too poor to use).
 */
export async function rejectFace(user: FaceReviewer, faceId: string, personId?: string): Promise<void> {
  const face = await findFace(user, faceId);
  if (face.status === 'REJECTED') throw AppError.badRequest(400, 'This face has already been set aside.');

  const target = personId ?? face.personId;
  if (face.status === 'CONFIRMED' && target !== face.personId) {
    throw AppError.badRequest(400, 'This face is confirmed as somebody else.');
  }
  if (target && !(await prisma.person.findUnique({ where: { id: target }, select: { id: true } }))) {
    throw AppError.notFound(404, 'That person was not found.');
  }

  await recordDecision('FACE_MATCH_REJECT', user, face, target ?? null);
  const decided = { reviewedById: user.id, reviewedAt: new Date() };
  await prisma.$transaction(async (tx) => {
    if (!target) {
      await tx.faceEmbedding.update({
        where: { id: faceId },
        data: { ...decided, status: 'REJECTED', decisionReason: 'POOR_QUALITY' },
      });
      return;
    }
    await tx.rejectedFacePair.upsert({
      where: { faceId_personId: { faceId, personId: target } },
      create: { faceId, personId: target },
      update: {},
    });
    await tx.faceEmbedding.update({
      where: { id: faceId },
      data: {
        ...decided,
        status: 'PENDING',
        decisionReason: 'VISUAL_MISMATCH',
        ...(face.personId === target ? { personId: null, identitySource: null } : {}),
      },
    });
  });
}
