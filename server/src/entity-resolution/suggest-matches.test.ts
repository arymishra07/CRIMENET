/** Possible matches are queued best first, kept current, and never reopened once decided. */
import { beforeEach, describe, expect, it, mock } from 'bun:test';
import { metaphone } from 'metaphone';

type Row = Record<string, any>;
let people: Row[];
let queue: Row[];
let vectors: Record<string, number[]>;

const db = {
  person: {
    findMany: async ({ where }: Row) =>
      people.filter((p) => {
        if (where.id?.in && !where.id.in.includes(p.id)) return false;
        if (where.ownershipClaims && p.ownershipClaims.length === 0) return false;
        return !where.caseLinks || p.caseLinks.some((link: Row) => link.caseId === where.caseLinks.some.caseId);
      }),
  },
  // The name search itself is Postgres's; here everybody else is returned and the scoring decides.
  $queryRaw: async (_sql: unknown, id: string) => people.filter((p) => p.id !== id).map(({ id: other }) => ({ id: other })),
  ownership: { findMany: async () => [] },
  $executeRaw: async () => 1,
  $transaction: async (work: (tx: unknown) => unknown) => work(db),
  entityResolutionCandidate: {
    findMany: async () => queue,
    create: async ({ data }: Row) => void queue.push({ id: `m${queue.length}`, ...data }),
    update: async ({ where, data }: Row) => void Object.assign(queue.find((row) => row.id === where.id)!, data),
  },
};
mock.module('../lib/db.js', () => ({ default: db }));
mock.module('../vector-search/face-vector.service.js', () => ({
  fetchFaceVector: async (id: string) => vectors[id],
  searchFacesScoped: async () => ({ matches: [] }),
}));

const { suggestMatches } = await import('./suggest-matches.service.js');

let born = 0;
const person = (id: string, name: string, caseId: string, over: Row = {}): Row => ({
  id, fullName: name, nameNormalized: name.toLowerCase(), phoneticKeyLat: metaphone(name), phoneticKeyIndic: null,
  dateOfBirth: null, isMinor: false, createdAt: new Date(2026, 0, (born += 1)),
  caseLinks: [{ caseId, sensitivity: 'NONE', case: { policeStationId: `station-${caseId}`, latitude: null, longitude: null } }],
  ownershipClaims: [], faceEmbeddings: [], ...over,
});
const phone = (phoneId: string) => ({ ownershipClaims: [{ phoneId, bankAccountId: null, vehicleId: null }] });

beforeEach(() => {
  queue = [];
  vectors = {};
  people = [
    person('old-plain', 'Ravi Kumar', 'case-9'),
    person('old-phone', 'Ravi Kumar', 'case-8', phone('ph-1')),
    person('new', 'Ravi Kumar', 'case-1', phone('ph-1')),
    person('other', 'Sunita Devi', 'case-7', phone('ph-1')),
  ];
});

describe('suggesting who may be the same person', () => {
  it('queues every likely record, the one with the same phone ahead of the one with only the name', async () => {
    expect(await suggestMatches('case-1', ['new'])).toBe(2);
    const ranked = [...queue].sort((a, b) => b.confidenceScore - a.confidenceScore);
    expect(ranked.map((row) => [row.candidatePersonId, row.tier])).toEqual([['old-phone', 'HIGH'], ['old-plain', 'MEDIUM']]);
    expect(queue.every((row) => row.status === 'PENDING' && row.sourcePersonId === 'new' && row.caseId === 'case-1')).toBe(true);
    expect(JSON.stringify(queue.map((row) => row.explanation))).not.toContain('ph-1');
  });

  it('queues nothing twice, and raises an open match when a shared number turns up later', async () => {
    people[1]!.ownershipClaims = [];
    await suggestMatches('case-1', ['new']);
    const before = queue.find((row) => row.candidatePersonId === 'old-phone')!.confidenceScore;
    Object.assign(people[1]!, phone('ph-1'));
    expect(await suggestMatches('case-1')).toBe(0);
    expect(queue).toHaveLength(2);
    expect(queue.find((row) => row.candidatePersonId === 'old-phone')!.confidenceScore).toBeGreaterThan(before);
  });

  it('does not ask again about a pair an officer has decided', async () => {
    queue = [{ id: 'm0', sourcePersonId: 'old-phone', candidatePersonId: 'new', status: 'REJECTED', caseId: 'case-8', confidenceScore: 0.9 }];
    expect(await suggestMatches('case-1', ['new'])).toBe(1);
    expect(queue[1]!.candidatePersonId).toBe('old-plain');
  });

  it('proposes one match for two people of the case, merging the newer record away', async () => {
    people = [person('first', 'Ravi Kumar', 'case-1', phone('ph-1')), person('second', 'Ravee Kumar', 'case-1', phone('ph-1'))];
    expect(await suggestMatches('case-1')).toBe(1);
    expect(queue[0]).toMatchObject({ sourcePersonId: 'second', candidatePersonId: 'first' });
  });

  it('keeps the best five', async () => {
    people = [person('new', 'Ravi Kumar', 'case-1'), ...Array.from({ length: 8 }, (_, i) => person(`p${i}`, 'Ravi Kumar', `case-${i + 2}`))];
    expect(await suggestMatches('case-1', ['new'])).toBe(5);
  });

  it('counts confirmed faces that look alike, but never those of a protected person', async () => {
    vectors = { fa: [1, 0], fb: [0.9, 0.1] };
    const face = (id: string) => ({ faceEmbeddings: [{ id }] });
    people = [person('new', 'Ravi Kumar', 'case-1', face('fa')), person('old', 'Ravi Kumar', 'case-2', face('fb'))];
    await suggestMatches('case-1', ['new']);
    expect(queue[0]!.explanation.faceSimilarity).toBeGreaterThan(0.9);

    queue = [];
    people[1]!.isMinor = true;
    await suggestMatches('case-1', ['new']);
    expect(queue[0]!.explanation.faceSimilarity).toBeNull();
  });
});
