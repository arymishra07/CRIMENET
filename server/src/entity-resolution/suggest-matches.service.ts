/**
 * Finds records that may be the same person and queues them, best first, for an officer to decide.
 *
 * It runs after the numbers in a file have been linked to their owners, so that a shared phone or
 * vehicle counts. Running it again brings open matches up to date; it never reopens a decided one.
 */
import prisma from '../lib/db.js';
import type { Prisma } from '../generated/prisma/client.js';
import { haversineKm } from '../cdr/location-trail.service.js';
import { minimumSimilarity } from '../face-recognition/face-match.service.js';
import { fetchFaceVector } from '../vector-search/face-vector.service.js';
import { logger } from '../utils/logger.js';
import { recordsBehind } from './decided-pairs.js';
import { scoreMatch, type NameKeys, type ScoredMatch, type Signals } from './secondary-signal.service.js';

const MATCHES_PER_PERSON = 5;
const SEARCH_LIMIT = 50;
const FACES_PER_PERSON = 5;
const NEARBY_KM = 5;

const personSelect = {
  id: true,
  fullName: true,
  nameNormalized: true,
  phoneticKeyLat: true,
  phoneticKeyIndic: true,
  dateOfBirth: true,
  isMinor: true,
  createdAt: true,
  caseLinks: {
    select: { caseId: true, sensitivity: true, case: { select: { policeStationId: true, latitude: true, longitude: true } } },
  },
  ownershipClaims: { select: { phoneId: true, bankAccountId: true, vehicleId: true } },
  faceEmbeddings: { where: { status: 'CONFIRMED' }, select: { id: true }, take: FACES_PER_PERSON },
} as const satisfies Prisma.PersonSelect;

type Row = Prisma.PersonGetPayload<{ select: typeof personSelect }>;
type AssetColumn = 'phoneId' | 'bankAccountId' | 'vehicleId';

const keysOf = (person: Row): NameKeys => ({
  name: person.nameNormalized ?? person.fullName?.toLowerCase() ?? '',
  phoneticLat: person.phoneticKeyLat,
  phoneticIndic: person.phoneticKeyIndic,
});

const held = (person: Row, column: AssetColumn) => new Set(person.ownershipClaims.flatMap((claim) => claim[column] ?? []));
const sharedCount = (a: Row, b: Row, column: AssetColumn) => [...held(a, column)].filter((id) => held(b, column).has(id)).length;

/** A resemblance must not point at a child or a protected person. */
const facesMayBeCompared = (person: Row) =>
  person.faceEmbeddings.length > 0 && !person.isMinor && person.caseLinks.every((link) => link.sensitivity === 'NONE');

function cosine(a: number[], b: number[]): number {
  let [dot, lengthA, lengthB] = [0, 0, 0];
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i]! * b[i]!;
    lengthA += a[i]! ** 2;
    lengthB += b[i]! ** 2;
  }
  return lengthA && lengthB ? dot / Math.sqrt(lengthA * lengthB) : 0;
}

type Vectors = Map<string, Promise<number[] | undefined>>;

async function faceSimilarity(a: Row, b: Row, vectors: Vectors): Promise<number | null> {
  if (!facesMayBeCompared(a) || !facesMayBeCompared(b)) return null;
  const load = (person: Row) =>
    Promise.all(
      person.faceEmbeddings.map(({ id }) => {
        if (!vectors.has(id)) vectors.set(id, fetchFaceVector(id));
        return vectors.get(id)!;
      }),
    );
  try {
    const [left, right] = await Promise.all([load(a), load(b)]);
    let best = 0;
    for (const x of left) for (const y of right) if (x && y && x.length === y.length) best = Math.max(best, cosine(x, y));
    return best >= minimumSimilarity() ? best : null;
  } catch (err) {
    // The other signals still stand without the face index.
    logger.warn({ err }, '[entity-resolution] faces could not be compared');
    return null;
  }
}

function nearby(a: Row, b: Row): boolean {
  return a.caseLinks.some(({ case: x }) =>
    b.caseLinks.some(({ case: y }) => {
      if (x.policeStationId === y.policeStationId) return true;
      if (x.latitude === null || x.longitude === null || y.latitude === null || y.longitude === null) return false;
      return haversineKm(x.latitude, x.longitude, y.latitude, y.longitude) <= NEARBY_KM;
    }),
  );
}

async function signalsBetween(a: Row, b: Row, vectors: Vectors): Promise<Signals> {
  const casesOfB = new Set(b.caseLinks.map((link) => link.caseId));
  const day = (person: Row) => person.dateOfBirth?.toISOString().slice(0, 10);
  return {
    sharedPhones: sharedCount(a, b, 'phoneId'),
    sharedAccounts: sharedCount(a, b, 'bankAccountId'),
    sharedVehicles: sharedCount(a, b, 'vehicleId'),
    sameDateOfBirth: day(a) && day(b) ? day(a) === day(b) : null,
    caseOverlap: a.caseLinks.some((link) => casesOfB.has(link.caseId)),
    nearby: nearby(a, b),
    faceSimilarity: await faceSimilarity(a, b, vectors),
  };
}

/** Everyone whose name is close to this one, and everyone recorded with the same number, account or plate. */
async function lookAlikes(person: Row): Promise<Row[]> {
  const { name, phoneticLat, phoneticIndic } = keysOf(person);
  const byName = await prisma.$queryRaw<{ id: string }[]>`
    SELECT id FROM "person"
    WHERE id != ${person.id}
      AND "mergedIntoId" IS NULL
      AND ("nameNormalized" % ${name} OR "phoneticKeyLat" = ${phoneticLat} OR "phoneticKeyIndic" = ${phoneticIndic})
    ORDER BY similarity("nameNormalized", ${name}) DESC, id
    LIMIT ${SEARCH_LIMIT}`;
  const assets = (['phoneId', 'bankAccountId', 'vehicleId'] as const).flatMap((column) => {
    const ids = [...held(person, column)];
    return ids.length > 0 ? [{ [column]: { in: ids } }] : [];
  });
  const byAsset = assets.length > 0
    ? await prisma.ownership.findMany({
        where: { OR: assets, personId: { not: person.id }, person: { mergedIntoId: null } },
        distinct: ['personId'],
        select: { personId: true },
        take: SEARCH_LIMIT,
      })
    : [];
  const ids = [...new Set([...byName.map((row) => row.id), ...byAsset.map((row) => row.personId)])];
  return ids.length > 0 ? prisma.person.findMany({ where: { id: { in: ids } }, select: personSelect }) : [];
}

interface Proposal {
  sourcePersonId: string;
  candidatePersonId: string;
  match: ScoredMatch;
  /** Outside a person's best few a match is not queued, but one already queued is still kept current. */
  queue: boolean;
}

const pairKey = (a: string, b: string) => [a, b].sort().join('|');

async function save(caseId: string, proposals: Proposal[]): Promise<number> {
  return prisma.$transaction(async (tx) => {
    // Two files of one case can finish together; without this both would queue the same pair.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`identity-matches:${caseId}`}))`;
    const ids = [...new Set(proposals.flatMap((p) => [p.sourcePersonId, p.candidatePersonId]))];
    // A pair stays decided after either record is merged into another one.
    const root = await recordsBehind(tx, ids);
    const behind = [...root.keys()];
    const known = await tx.entityResolutionCandidate.findMany({
      where: { sourcePersonId: { in: behind }, candidatePersonId: { in: behind } },
      select: { id: true, sourcePersonId: true, candidatePersonId: true, status: true, caseId: true, confidenceScore: true },
    });
    const decided = new Set<string>();
    const open = new Map<string, (typeof known)[number]>();
    for (const row of known) {
      const key = pairKey(row.sourcePersonId!, row.candidatePersonId);
      if (row.status !== 'PENDING') {
        decided.add(pairKey(root.get(row.sourcePersonId!) ?? row.sourcePersonId!, root.get(row.candidatePersonId) ?? row.candidatePersonId));
      }
      else if (row.caseId === caseId) open.set(key, row);
    }

    let queued = 0;
    for (const { sourcePersonId, candidatePersonId, match, queue } of proposals) {
      const key = pairKey(sourcePersonId, candidatePersonId);
      if (decided.has(key)) continue;
      const result = {
        confidenceScore: match.score,
        tier: match.tier,
        matchMethod: match.method,
        explanation: { ...match.explanation },
      };
      const waiting = open.get(key);
      if (waiting) {
        if (waiting.confidenceScore !== match.score) {
          await tx.entityResolutionCandidate.update({ where: { id: waiting.id }, data: result });
        }
      } else if (queue) {
        await tx.entityResolutionCandidate.create({
          data: { entityType: 'PERSON', sourcePersonId, candidatePersonId, caseId, status: 'PENDING', ...result },
        });
        queued += 1;
      }
    }
    return queued;
  });
}

/**
 * Looks for matches for these people, or for everyone on the case who has a number, account or
 * vehicle when none are named. Returns how many new matches were queued.
 */
export async function suggestMatches(caseId: string, personIds?: string[]): Promise<number> {
  const people = await prisma.person.findMany({
    where: {
      mergedIntoId: null,
      caseLinks: { some: { caseId } },
      ...(personIds ? { id: { in: personIds } } : { ownershipClaims: { some: {} } }),
    },
    select: personSelect,
  });

  const vectors: Vectors = new Map();
  const proposals = new Map<string, Proposal>();
  for (const person of people) {
    if (!keysOf(person).name) continue;
    const found: { other: Row; match: ScoredMatch }[] = [];
    for (const other of await lookAlikes(person)) {
      const match = scoreMatch(keysOf(person), keysOf(other), await signalsBetween(person, other, vectors));
      if (match) found.push({ other, match });
    }
    found.sort((a, b) => b.match.score - a.match.score || b.match.explanation.fuzzyScore - a.match.explanation.fuzzyScore);
    for (const [rank, { other, match }] of found.entries()) {
      const key = pairKey(person.id, other.id);
      const queue = rank < MATCHES_PER_PERSON || proposals.get(key)?.queue === true;
      // The record merged away is one of this case; between two of its own, the newer one.
      const otherIsNewer = other.caseLinks.some((link) => link.caseId === caseId) && other.createdAt > person.createdAt;
      const [source, kept] = otherIsNewer ? [other, person] : [person, other];
      proposals.set(key, { sourcePersonId: source.id, candidatePersonId: kept.id, match, queue });
    }
  }
  return proposals.size > 0 ? save(caseId, [...proposals.values()]) : 0;
}
