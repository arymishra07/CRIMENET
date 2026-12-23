/**
 * What stands in the graph database for a protected person: a node with ties and without a name, and their numbers,
 * accounts and vehicles without the number. The graph is a copy that tools read freely, so it is not trusted with them.
 */
import prisma from '../lib/db.js';
import { notToBeNamed } from '../people/people.access.js';

export const NODE_WITHOUT_NAME = 'Protected person';
export const NODE_WITHOUT_NUMBER = 'Protected number';

/** Of these people, those whose name is not written. A node is shared by all cases, so a mark in any of them counts. */
export async function namelessPeople(people: Array<{ id: string; isMinor?: boolean }>): Promise<Set<string>> {
  const marked = await notToBeNamed(people.map((person) => person.id));
  return new Set(people.filter((person) => person.isMinor || marked.has(person.id)).map((person) => person.id));
}

/** Of these phones, accounts or vehicles, those that somebody protected uses, in whatever case that is known from. */
export async function numberlessAssets(column: 'phoneId' | 'bankAccountId' | 'vehicleId', ids: string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const claims = await prisma.ownership.findMany({ where: { [column]: { in: ids } }, select: { [column]: true, person: { select: { id: true, isMinor: true } } } }) as unknown as
    Array<Record<string, string> & { person: { id: string; isMinor: boolean } }>;
  const nameless = await namelessPeople(claims.map((claim) => claim.person));
  return new Set(claims.filter((claim) => nameless.has(claim.person.id)).map((claim) => claim[column]!));
}
