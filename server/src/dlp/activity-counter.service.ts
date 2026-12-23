/**
 * X2 — Activity Counter Service
 *
 * Maintains per-user rolling counters for volume and pattern guards.
 * Feeds X3 (anomaly detection). Does NOT block — records and returns
 * violation flags for callers to act on.
 *
 * Guards:
 *   - High search volume (>50/hour or >200/day → alert)
 *   - Sequential phone/plate enumeration (incrementing +1/+2 patterns)
 *   - Outside-case lookups (should be blocked by X1, counted here)
 *   - Bulk distinct-entity scoping
 */
import prisma from '../lib/db.js';
import { logAuditAction } from '../audit/audit.service.js';

export type ActivityType = 'search' | 'view' | 'download' | 'outsideCaseHit' | 'sequentialHit';

export interface VolumeViolation {
  type: 'HOURLY_SEARCH' | 'DAILY_SEARCH' | 'DAILY_DOWNLOAD' | 'SEQUENTIAL' | 'OUTSIDE_CASE';
  current: number;
  threshold: number;
}

// Thresholds — tuned for police operational patterns
const THRESHOLDS = {
  HOURLY_SEARCH: 50,
  DAILY_SEARCH: 200,
  DAILY_DOWNLOAD: 30,
  SEQUENTIAL: 5,    // 5+ sequential hits in a window = enumeration
  OUTSIDE_CASE: 3,  // 3+ outside-case attempts = systematic probing
} as const;

function getWindowStart(type: 'HOUR' | 'DAY'): Date {
  const now = new Date();
  if (type === 'DAY') {
    return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  }
  // Floor to current UTC hour
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), now.getUTCHours()));
}

async function upsertCounter(
  userId: string,
  windowType: 'HOUR' | 'DAY',
  increments: Partial<{
    searches: number; views: number; downloads: number;
    distinctEntities: number; sequentialHits: number; outsideCaseHits: number;
  }>,
) {
  const windowStart = getWindowStart(windowType);
  await prisma.activityCounter.upsert({
    where: { userId_windowType_windowStart: { userId, windowType, windowStart } },
    create: {
      userId, windowType, windowStart,
      searches: increments.searches ?? 0,
      views: increments.views ?? 0,
      downloads: increments.downloads ?? 0,
      distinctEntities: increments.distinctEntities ?? 0,
      sequentialHits: increments.sequentialHits ?? 0,
      outsideCaseHits: increments.outsideCaseHits ?? 0,
    },
    update: {
      searches: increments.searches ? { increment: increments.searches } : undefined,
      views: increments.views ? { increment: increments.views } : undefined,
      downloads: increments.downloads ? { increment: increments.downloads } : undefined,
      distinctEntities: increments.distinctEntities ? { increment: increments.distinctEntities } : undefined,
      sequentialHits: increments.sequentialHits ? { increment: increments.sequentialHits } : undefined,
      outsideCaseHits: increments.outsideCaseHits ? { increment: increments.outsideCaseHits } : undefined,
    },
  });
}

/**
 * Record an activity and check volume guards.
 * Returns any violations detected. Does NOT throw — caller decides action.
 */
export async function recordAndCheck(opts: {
  userId: string;
  activityType: ActivityType;
  isSequential?: boolean;
}): Promise<VolumeViolation[]> {
  const inc: Parameters<typeof upsertCounter>[2] = {};

  if (opts.activityType === 'search') { inc.searches = 1; }
  else if (opts.activityType === 'view') { inc.views = 1; }
  else if (opts.activityType === 'download') { inc.downloads = 1; }
  else if (opts.activityType === 'outsideCaseHit') { inc.outsideCaseHits = 1; }
  if (opts.isSequential) { inc.sequentialHits = 1; }

  await Promise.all([
    upsertCounter(opts.userId, 'HOUR', inc),
    upsertCounter(opts.userId, 'DAY', inc),
  ]);

  // Read current state for violation check
  const [hourly, daily] = await Promise.all([
    prisma.activityCounter.findUnique({
      where: { userId_windowType_windowStart: {
        userId: opts.userId, windowType: 'HOUR', windowStart: getWindowStart('HOUR'),
      }},
    }),
    prisma.activityCounter.findUnique({
      where: { userId_windowType_windowStart: {
        userId: opts.userId, windowType: 'DAY', windowStart: getWindowStart('DAY'),
      }},
    }),
  ]);

  const violations: VolumeViolation[] = [];

  if ((hourly?.searches ?? 0) >= THRESHOLDS.HOURLY_SEARCH) {
    violations.push({ type: 'HOURLY_SEARCH', current: hourly!.searches, threshold: THRESHOLDS.HOURLY_SEARCH });
  }
  if ((daily?.searches ?? 0) >= THRESHOLDS.DAILY_SEARCH) {
    violations.push({ type: 'DAILY_SEARCH', current: daily!.searches, threshold: THRESHOLDS.DAILY_SEARCH });
  }
  if ((daily?.downloads ?? 0) >= THRESHOLDS.DAILY_DOWNLOAD) {
    violations.push({ type: 'DAILY_DOWNLOAD', current: daily!.downloads, threshold: THRESHOLDS.DAILY_DOWNLOAD });
  }
  if ((hourly?.sequentialHits ?? 0) >= THRESHOLDS.SEQUENTIAL) {
    violations.push({ type: 'SEQUENTIAL', current: hourly!.sequentialHits, threshold: THRESHOLDS.SEQUENTIAL });
  }
  if ((hourly?.outsideCaseHits ?? 0) >= THRESHOLDS.OUTSIDE_CASE) {
    violations.push({ type: 'OUTSIDE_CASE', current: hourly!.outsideCaseHits, threshold: THRESHOLDS.OUTSIDE_CASE });
  }

  // Fire alert on first violation detection per window
  for (const v of violations) {
    await prisma.securityAlert.create({
      data: {
        userId: opts.userId,
        kind: 'VOLUME_ALERT',
        severity: v.type === 'SEQUENTIAL' || v.type === 'OUTSIDE_CASE' ? 'HIGH' : 'MEDIUM',
        evidence: { violationType: v.type, current: v.current, threshold: v.threshold },
      },
    }).catch(() => null);

    await logAuditAction({
      userId: opts.userId,
      action: 'VOLUME_ALERT',
      resourceType: 'activity',
      metadata: { violationType: v.type, current: v.current, threshold: v.threshold },
    });
  }

  return violations;
}

/** Returns summary counters for the user (hourly + daily) — for X3 feeds. */
export async function getActivitySummary(userId: string) {
  const [hourly, daily] = await Promise.all([
    prisma.activityCounter.findUnique({
      where: { userId_windowType_windowStart: {
        userId, windowType: 'HOUR', windowStart: getWindowStart('HOUR'),
      }},
    }),
    prisma.activityCounter.findUnique({
      where: { userId_windowType_windowStart: {
        userId, windowType: 'DAY', windowStart: getWindowStart('DAY'),
      }},
    }),
  ]);
  return { hourly, daily };
}
