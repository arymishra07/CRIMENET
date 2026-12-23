import prisma from '../lib/db.js';
import { env } from '../env.js';
import type { AuditStats } from './audit-stats.schemas.js';
import { lastChainCheck } from './audit-verify.service.js';
import type { Prisma } from '../generated/prisma/client.js';

const TOP = 4;
const dayAgo = () => new Date(Date.now() - 24 * 60 * 60 * 1000);

/** Who appears most in the last day of the log. */
async function busiestActors(scope: Prisma.AuditLogWhereInput): Promise<AuditStats['topActors']> {
  const groups = await prisma.auditLog.groupBy({
    by: ['userId'],
    where: { AND: [scope, { createdAt: { gte: dayAgo() }, userId: { not: null } }] },
    _count: { _all: true },
    orderBy: { _count: { userId: 'desc' } },
    take: TOP,
  });
  const users = await prisma.user.findMany({
    where: { id: { in: groups.flatMap((group) => (group.userId ? [group.userId] : [])) } },
    select: { id: true, name: true, role: true },
  });
  const byId = new Map(users.map((user) => [user.id, user]));
  return groups.map((group) => ({
    userId: group.userId ?? '',
    name: byId.get(group.userId ?? '')?.name,
    role: byId.get(group.userId ?? '')?.role ?? undefined,
    count: group._count._all,
  }));
}

/** Which cases the last day of the log touches most. Identifiers only: the reader may not see cases. */
async function busiestCases(scope: Prisma.AuditLogWhereInput): Promise<AuditStats['topAccessedCases']> {
  const groups = await prisma.auditLog.groupBy({
    by: ['caseId'],
    where: { AND: [scope, { createdAt: { gte: dayAgo() }, caseId: { notIn: ['', 'undefined', 'null'] } }] },
    _count: { _all: true },
    orderBy: { _count: { caseId: 'desc' } },
    take: TOP,
  });
  return groups.map((group) => ({ caseId: group.caseId ?? '', count: group._count._all }));
}

/** The totals are for the whole system; the people and cases named are only those in `scope`. */
export async function getAuditStats(scope: Prisma.AuditLogWhereInput): Promise<AuditStats> {
  const [
    totalEvents,
    deniedEvents,
    tripwireHits,
    breakGlass,
    alertsCritical,
    alertsHigh,
    alertsMedium,
    alertsLow,
    lastLog
  ] = await Promise.all([
    prisma.auditLog.count(),
    prisma.auditLog.count({ where: { outcome: 'DENIED' } }),
    prisma.auditLog.count({ where: { action: 'TRIPWIRE_HIT' } }),
    // Grants still running, not every time one was ever used.
    prisma.breakGlassGrant.count({ where: { expiresAt: { gt: new Date() } } }),
    prisma.securityAlert.count({ where: { severity: 'CRITICAL', status: 'OPEN' } }),
    prisma.securityAlert.count({ where: { severity: 'HIGH', status: 'OPEN' } }),
    prisma.securityAlert.count({ where: { severity: 'MEDIUM', status: 'OPEN' } }),
    prisma.securityAlert.count({ where: { severity: 'LOW', status: 'OPEN' } }),
    prisma.auditLog.findFirst({ orderBy: { seq: 'desc' }, select: { seq: true, createdAt: true } })
  ]);

  const hourly = await prisma.$queryRaw`
    SELECT date_trunc('hour', "createdAt") as hour, count(*) as count
    FROM audit_log
    WHERE "createdAt" >= NOW() - INTERVAL '24 hours'
    GROUP BY hour
    ORDER BY hour ASC;
  ` as { hour: Date; count: bigint | number }[];

  const lastCheck = lastChainCheck();
  const [topActors, topAccessedCases] = await Promise.all([busiestActors(scope), busiestCases(scope)]);

  return {
    chainIntegrity: {
      latestSeq: lastLog ? Number(lastLog.seq) : 0,
      lastCheck: lastCheck && { status: lastCheck.status, checkedCount: lastCheck.checkedCount, checkedAt: lastCheck.checkedAt }
    },
    eventsPerHour: hourly.map(h => ({ hour: new Date(h.hour).toISOString(), count: Number(h.count) })),
    outcomes: {
      allowed: totalEvents - deniedEvents,
      denied: deniedEvents
    },
    alerts: {
      critical: alertsCritical,
      high: alertsHigh,
      medium: alertsMedium,
      low: alertsLow
    },
    counters: {
      tripwireHits,
      tripwiresEnabled: env.TRIPWIRES_ENABLED,
      breakGlass
    },
    topAccessedCases,
    topActors
  };
}
