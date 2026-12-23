/**
 * Station-scope helper — injects station filter into Prisma where clauses.
 * Updated for P04: new roles SUPERVISOR/ANALYST/FORENSIC_EXPERT.
 *
 * Scoping rules:
 *  ADMIN      → no restriction
 *  AUDIT_LOGGER → no restriction (audit trail reads any resource by design)
 *  every other role, also one added later → own station; use buildCaseScope() for cases
 */
import { Role } from './policy/index.js';
import type { Role as RoleType } from './policy/types.js';

const EVERY_STATION: RoleType[] = [Role.ADMIN, Role.AUDIT_LOGGER];

/**
 * Returns a Prisma `where`-compatible object with `policeStationId` injected
 * when the caller's role is station-scoped.
 */
export function withStationScope<T extends Record<string, unknown>>(
  role: RoleType,
  policeStationId: string | null | undefined,
  baseWhere: T,
): T & { policeStationId?: string } {
  if (EVERY_STATION.includes(role)) return baseWhere;
  return {
    ...baseWhere,
    policeStationId: policeStationId ?? '__no_station__',
  };
}
