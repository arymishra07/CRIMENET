/** A merge takes the location sightings with it, and undoing the merge gives them back. */
import { describe, expect, it } from 'bun:test';
import { casesHoldingPerson, mergePeople, moveRecordSchema, unmergePeople } from '../src/entity-resolution/merge.service.js';

type Row = Record<string, any>;
const sightings: Row[] = [{ id: 'prox-1', personId: 'src', sourceEvidence: { caseId: 'case-9' } }];
const people: Record<string, Row> = {
  src: { id: 'src', fullName: 'A', aliases: [], isMinor: false, mergedIntoId: null },
  dst: { id: 'dst', fullName: 'B', aliases: [], isMinor: false, mergedIntoId: null },
};
const empty = { findMany: async () => [], findFirst: async () => null, updateMany: async () => ({ count: 0 }), update: async () => ({}), create: async () => ({}), delete: async () => ({}) };
const proximity = {
  findMany: async ({ where }: Row) => sightings.filter((s) => s.personId === where.personId),
  updateMany: async ({ where, data }: Row) => {
    const found = sightings.filter((s) => where.id.in.includes(s.id) && (!where.personId || s.personId === where.personId));
    found.forEach((s) => Object.assign(s, data));
    return { count: found.length };
  },
};
const tables: Row = {
  person: { findUnique: async ({ where }: Row) => ({ ...people[where.id] }), update: async () => ({}) },
  physicalProximity: proximity,
};
const tx = new Proxy(tables, { get: (target, name: string) => target[name] ?? empty }) as never;

describe('location sightings in a merge', () => {
  it('counts the case a sighting came from among those the merge touches', async () => {
    expect(await casesHoldingPerson(tx, 'src')).toEqual(['case-9']);
  });

  it('moves them to the kept record and puts them back on undo', async () => {
    const moved = await mergePeople(tx, 'src', 'dst', 'cand-1');
    expect(sightings[0]!.personId).toBe('dst');
    await unmergePeople(tx, 'src', 'dst', moveRecordSchema.parse(moved));
    expect(sightings[0]!.personId).toBe('src');
  });

  it('still reads a merge recorded before sightings were moved', () => {
    const old = { aliasesAdded: [], targetWasMinor: false, caseLinks: [], droppedCaseLinks: [], faces: [], ownership: [], mentions: [], droppedMentions: [], coOccurrencesAsA: [], coOccurrencesAsB: [], droppedCoOccurrences: [], associationsAsA: [], associationsAsB: [], droppedAssociations: [], candidatesAsCandidate: [], candidatesAsSource: [] };
    expect(moveRecordSchema.parse(old).proximities).toEqual([]);
  });
});
