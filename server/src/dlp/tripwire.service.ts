/**
 * X2 — Tripwire Service
 *
 * Tripwires are SYNTHETIC decoy records created ONLY by AUDIT_LOGGER role.
 * They are NEVER real people, cases, or files.
 * They are NEVER auto-seeded — always created via POST /api/tripwires.
 *
 * ⚠ Legal note: TRIPWIRES_ENABLED defaults to false.
 * Enabling requires explicit counsel confirmation that seeding synthetic
 * decoy records in a live police system is permitted under applicable law.
 *
 * Any non-auditor access to a tripwire resource fires a SILENT HIGH
 * SecurityAlert visible only to the AUDIT_LOGGER role. The subject of
 * the alert is never notified, nor is the case owner.
 */
import prisma from '../lib/db.js';
import { env } from '../env.js';
import { AppError } from '../types/app-error.js';
import { logAuditAction } from '../audit/audit.service.js';
import type { TripwireResourceType } from '../generated/prisma/enums.js';

// In-memory cache: resourceType:resourceId → isTripwire (30 s TTL)
const cache = new Map<string, { isTripwire: boolean; ts: number }>();
const CACHE_TTL_MS = 30_000;

function cacheKey(resourceType: string, resourceId: string): string {
  return `${resourceType}:${resourceId}`;
}

/**
 * Fast check: is this resource a tripwire?
 * Uses a short-lived in-process cache to avoid a DB hit on every request.
 */
export async function isTripwireResource(
  resourceType: TripwireResourceType,
  resourceId: string,
): Promise<boolean> {
  const key = cacheKey(resourceType, resourceId);
  const cached = cache.get(key);
  if (cached && Date.now() - cached.ts < CACHE_TTL_MS) return cached.isTripwire;

  const record = await prisma.tripwireRecord.findUnique({
    where: { resourceType_resourceId: { resourceType, resourceId } },
    select: { active: true },
  });

  const isTripwire = record?.active === true;
  cache.set(key, { isTripwire, ts: Date.now() });
  return isTripwire;
}

/**
 * Check if the accessing user is triggering a tripwire.
 * If yes: fire a silent HIGH SecurityAlert, write TripwireHit, log audit.
 * Returns true if a tripwire was hit (caller should proceed normally — silent).
 */
export async function checkTripwire(opts: {
  resourceType: TripwireResourceType;
  resourceId: string;
  userId: string;
  userRole: string;
  action: string;
}): Promise<boolean> {
  if (!env.TRIPWIRES_ENABLED) return false;
  if (opts.userRole === 'AUDIT_LOGGER') return false; // Auditors can see tripwires

  const tripwire = await prisma.tripwireRecord.findUnique({
    where: { resourceType_resourceId: { resourceType: opts.resourceType, resourceId: opts.resourceId } },
    select: { id: true, active: true },
  });

  if (!tripwire?.active) return false;

  // Fire silent alert — do NOT throw, do NOT notify case owner
  const alert = await prisma.securityAlert.create({
    data: {
      userId: opts.userId,
      kind: 'TRIPWIRE_HIT',
      severity: 'HIGH',
      evidence: {
        resourceType: opts.resourceType,
        resourceId: opts.resourceId,
        action: opts.action,
        tripwireId: tripwire.id,
      },
    },
  }).catch(() => null);

  await prisma.tripwireHit.create({
    data: {
      tripwireId: tripwire.id,
      hitByUserId: opts.userId,
      action: opts.action,
      alertId: alert?.id ?? null,
    },
  }).catch(() => null);

  await logAuditAction({
    userId: opts.userId,
    action: 'TRIPWIRE_HIT',
    resourceType: opts.resourceType.toLowerCase(),
    resourceId: opts.resourceId,
    metadata: { tripwireId: tripwire.id, alertId: alert?.id },
  });

  return true;
}

/** Create a new tripwire record. AUDIT_LOGGER only. */
export async function createTripwire(opts: {
  resourceType: TripwireResourceType;
  resourceId: string;
  templateName: string;
  stationId: string;
  createdById: string;
  rotateAfterDays?: number;
}): Promise<string> {
  if (!env.TRIPWIRES_ENABLED) {
    throw AppError.forbidden(403, 'Tripwires are disabled. Set TRIPWIRES_ENABLED=true after counsel confirmation.');
  }

  const rotateAt = opts.rotateAfterDays
    ? new Date(Date.now() + opts.rotateAfterDays * 86400_000)
    : undefined;

  const record = await prisma.tripwireRecord.create({
    data: {
      resourceType: opts.resourceType,
      resourceId: opts.resourceId,
      templateName: opts.templateName,
      stationId: opts.stationId,
      createdById: opts.createdById,
      rotateAt,
    },
  });

  // Invalidate cache
  cache.delete(cacheKey(opts.resourceType, opts.resourceId));

  await logAuditAction({
    userId: opts.createdById,
    action: 'TRIPWIRE_CREATE',
    resourceType: 'tripwire',
    resourceId: record.id,
    metadata: { resourceType: opts.resourceType, resourceId: opts.resourceId, templateName: opts.templateName },
  });

  return record.id;
}

/** Deactivate a tripwire (soft delete). */
export async function deactivateTripwire(tripwireId: string, userId: string): Promise<void> {
  const record = await prisma.tripwireRecord.findUniqueOrThrow({ where: { id: tripwireId } });
  await prisma.tripwireRecord.update({ where: { id: tripwireId }, data: { active: false } });
  cache.delete(cacheKey(record.resourceType, record.resourceId));
  await logAuditAction({
    userId, action: 'TRIPWIRE_ROTATE', resourceType: 'tripwire', resourceId: tripwireId,
    metadata: { action: 'deactivated' },
  });
}

/** Hit statistics for a station — AUDIT_LOGGER only. */
export async function getTripwireStats(stationId: string): Promise<{
  total: number; active: number; hits: number;
}> {
  const [total, active, hits] = await Promise.all([
    prisma.tripwireRecord.count({ where: { stationId } }),
    prisma.tripwireRecord.count({ where: { stationId, active: true } }),
    prisma.tripwireHit.count({
      where: { tripwire: { stationId } },
    }),
  ]);
  return { total, active, hits };
}
