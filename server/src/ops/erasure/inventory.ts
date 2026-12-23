/** What is held of one case, place by place, as counts. No name, text or id of a record is taken along. */
import { createHash } from 'node:crypto';
import { z } from 'zod';
import prisma from '../../lib/db.js';
import { pinnedScope } from './case-scope.js';
import { countGraph, graphIds } from './count-graph.js';
import { COUNTERS, type Count } from './count-places.js';
import { PLACES, type Place, type PlaceId } from './places.js';

/** The rules an inventory and a rehearsal follow. Raise it when the list of places or its plans change. */
export const POLICY_VERSION = 'erasure-rehearsal-1';

const inventorySchema = z.object({
  policyVersion: z.string(),
  /** From the retention policy BACKUPS. Null: nobody has set it. */
  backupDays: z.number().nullable(),
  places: z.array(z.object({ place: z.string(), goes: z.number(), shared: z.number(), stays: z.number().nullable() })),
});
export type Inventory = z.infer<typeof inventorySchema>;
export const storedInventory = (value: unknown): Inventory => inventorySchema.parse(value);

/** Only reads. All tables are read as they were at one moment. */
export async function takeInventory(caseId: string): Promise<Inventory> {
  const { counts, ids, backups } = await prisma.$transaction(async (db) => {
    const scope = await pinnedScope(db, caseId);
    const counts = new Map<PlaceId, Count>();
    for (const [place, count] of Object.entries(COUNTERS)) counts.set(place as PlaceId, await count(scope));
    return { counts, ids: await graphIds(scope), backups: await db.retentionPolicy.findUnique({ where: { category: 'BACKUPS' } }) };
  }, { isolationLevel: 'RepeatableRead', timeout: 120_000, maxWait: 10_000 });
  for (const [place, count] of Object.entries(await countGraph(caseId, ids))) counts.set(place as PlaceId, count);
  return {
    policyVersion: POLICY_VERSION,
    backupDays: backups?.days ?? null,
    places: PLACES.map(({ id }) => ({ place: id, ...counts.get(id)! })),
  };
}

/** The same for the same counts, also after the database has put the keys of the stored copy in another order. */
export function inventoryHash({ policyVersion, backupDays, places }: Inventory): string {
  const lines = places.map(({ place, goes, shared, stays }) => [place, goes, shared, stays]);
  return createHash('sha256').update(JSON.stringify([policyVersion, backupDays, lines])).digest('hex');
}

/** What an erasure would touch. Entries that stay may grow: this procedure itself is written to the audit log. */
const work = ({ policyVersion, places }: Inventory) => JSON.stringify([policyVersion, places.map(({ place, goes, shared }) => [place, goes, shared])]);
export const sameWork = (a: Inventory, b: Inventory): boolean => work(a) === work(b);

export const placeOf = (id: string): Place | undefined => PLACES.find((place) => place.id === id);

/** The day the last backup made on `from` ends. */
export const backupsEnd = (from: Date, days: number | null): string | null =>
  days === null ? null : new Date(from.getTime() + days * 86_400_000).toISOString();
