/**
 * Who a face might be. The result is only ever a suggestion for an officer to accept or refuse.
 */
import { searchFacesScoped } from '../vector-search/face-vector.service.js';
import prisma from '../lib/db.js';
import { env } from '../env.js';
import { notToBeNamed } from '../people/people.access.js';
import type { Role } from '../auth/rbac.policy.js';

/**
 * Below this cosine similarity two faces are not offered as the same person. 0.363 is the threshold
 * OpenCV publishes for SFace (measured on LFW, not on police photographs). No figure has been
 * measured for the other engine, so it gets a stricter one.
 */
const MIN_SIMILARITY: Record<string, number> = { opencv_sface: 0.363, insightface: 0.4 };
const STRICTEST = 0.4;
export const minimumSimilarity = () => MIN_SIMILARITY[env.FACE_MATCH_ENGINE] ?? STRICTEST;

/** Enough neighbours that faces nobody has named do not crowd out the named ones. */
const NEIGHBOURS = 100;

export interface FaceCandidate {
  person: { id: string; fullName: string };
  score: number;
  topEmbeddings: string[];
}

export async function matchFace(
  embedding: number[],
  role: Role,
  policeStationId?: string | null,
  probeFaceId?: string,
): Promise<FaceCandidate[]> {
  const minimum = minimumSimilarity();
  const { matches } = await searchFacesScoped(embedding, role, policeStationId, NEIGHBOURS);
  const scores = new Map<string, number>(
    matches.filter((m) => m.id !== probeFaceId && (m.score ?? 0) >= minimum).map((m) => [m.id, m.score ?? 0]),
  );
  if (scores.size === 0) return [];

  // Only a face an officer has confirmed speaks for a person: a resemblance cannot vouch for the next one.
  const gallery = await prisma.faceEmbedding.findMany({
    where: { id: { in: [...scores.keys()] }, status: 'CONFIRMED', personId: { not: null } },
    select: { id: true, person: { select: { id: true, fullName: true, isMinor: true, mergedIntoId: true } } },
  });

  const refused = probeFaceId
    ? await prisma.rejectedFacePair.findMany({ where: { faceId: probeFaceId }, select: { personId: true } })
    : [];
  const refusedIds = new Set(refused.map((pair) => pair.personId));

  const byPerson = new Map<string, { fullName: string; faces: { id: string; score: number }[] }>();
  for (const face of gallery) {
    const person = face.person;
    // A child is never put forward by a resemblance, and a merged record is not a person any more.
    if (!person?.fullName || person.isMinor || person.mergedIntoId || refusedIds.has(person.id)) continue;
    const entry = byPerson.get(person.id) ?? { fullName: person.fullName, faces: [] };
    entry.faces.push({ id: face.id, score: scores.get(face.id) ?? 0 });
    byPerson.set(person.id, entry);
  }

  const sensitive = await notToBeNamed([...byPerson.keys()]);

  return [...byPerson.entries()]
    .filter(([personId]) => !sensitive.has(personId))
    .map(([personId, { fullName, faces }]) => {
      const best = faces.sort((a, b) => b.score - a.score).slice(0, 5);
      const top = best.slice(0, 2);
      return {
        person: { id: personId, fullName },
        score: top.reduce((sum, face) => sum + face.score, 0) / top.length,
        topEmbeddings: best.map((face) => face.id),
      };
    })
    .sort((a, b) => b.score - a.score);
}
