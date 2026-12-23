/** A decision about two records also covers the records merged into each of them. */
import type { Prisma } from '../generated/prisma/client.js';

type Db = Pick<Prisma.TransactionClient, 'person' | 'entityResolutionCandidate'>;

/** Each of these records and every record merged into it, mapped to the one of these it is part of. */
export async function recordsBehind(db: Db, ids: string[]): Promise<Map<string, string>> {
  const root = new Map(ids.map((id) => [id, id]));
  let next = ids;
  while (next.length > 0) {
    const rows = await db.person.findMany({ where: { mergedIntoId: { in: next } }, select: { id: true, mergedIntoId: true } });
    next = [];
    for (const { id, mergedIntoId } of rows) {
      const of = mergedIntoId ? root.get(mergedIntoId) : undefined;
      if (of && !root.has(id)) {
        root.set(id, of);
        next.push(id);
      }
    }
  }
  return root;
}

/** Whether an officer has said that something now in one record is not something in the other. */
export async function refusedBefore(db: Db, a: string, b: string, exceptId: string): Promise<boolean> {
  const root = await recordsBehind(db, [a, b]);
  const behind = { in: [...root.keys()] };
  const refused = await db.entityResolutionCandidate.findMany({
    where: { status: 'REJECTED', id: { not: exceptId }, sourcePersonId: behind, candidatePersonId: behind },
    select: { sourcePersonId: true, candidatePersonId: true },
  });
  return refused.some((row) => root.get(row.sourcePersonId!) !== root.get(row.candidatePersonId));
}
