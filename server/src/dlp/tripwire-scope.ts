/**
 * X2 — Tripwire Scope Helper
 *
 * Every non-AUDIT_LOGGER Prisma query against evidence, person, phone,
 * vehicle, bankAccount, or case must call `tripwireWhere()` to exclude
 * synthetic decoy records from results.
 *
 * Usage:
 *   prisma.evidenceFile.findMany({ where: { caseId, ...tripwireWhere() } })
 */
import type { Role } from '../auth/policy/types.js';
import type { TripwireResourceType } from '../generated/prisma/enums.js';
import prisma from '../lib/db.js';
import { env } from '../env.js';

/**
 * The active decoys of one kind, for maps, analytics, exports and answers to leave out. None,
 * and no query, while tripwires are off. Ordinary reads must not use this: a decoy has to be
 * reachable for opening it to raise the alert.
 */
export async function decoyIds(type: TripwireResourceType): Promise<string[]> {
  if (!env.TRIPWIRES_ENABLED) return [];
  const rows = await prisma.tripwireRecord.findMany({
    where: { resourceType: type, active: true },
    select: { resourceId: true },
  });
  return rows.map((row) => row.resourceId);
}

/** A Prisma condition leaving them out; nothing to add when there are none. */
export const notDecoy = (ids: string[]) => (ids.length ? { id: { notIn: ids } } : {});

/** The same for rows already read, matched on whichever id of theirs is of that kind. */
export async function dropDecoys<T>(type: TripwireResourceType, rows: T[], idOf: (row: T) => string | null | undefined): Promise<T[]> {
  const decoys = new Set(await decoyIds(type));
  if (decoys.size === 0) return rows;
  return rows.filter((row) => !decoys.has(idOf(row) ?? ''));
}

/**
 * Returns `{ isTripwire: false }` for regular queries.
 * AUDIT_LOGGER role bypasses exclusion so they can see tripwire hits.
 */
export function tripwireWhere(role?: Role): { isTripwire?: false } {
  if (role === 'AUDIT_LOGGER') return {};
  return { isTripwire: false };
}

/**
 * Boolean predicate for in-memory filtering when Prisma where isn't used.
 * e.g., filtering arrays returned from graph or vector search.
 */
export function isNotTripwire(isTripwire: boolean, role?: Role): boolean {
  if (role === 'AUDIT_LOGGER') return true;
  return !isTripwire;
}
