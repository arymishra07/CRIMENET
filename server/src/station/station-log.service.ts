/**
 * The audit log of one station, for its cyber security head. The entries themselves name cases, files and reasons, so
 * each field below is one that was chosen, and everything else stays out.
 */
import prisma from '../lib/db.js';
import type { SessionUser } from '../auth/session-user.js';
import { stationOf } from './sign-in-security.service.js';
import type { StationLogEntry } from './station.schemas.js';

const SHOWN = 100;

export async function stationLog(user: SessionUser, before?: string): Promise<StationLogEntry[]> {
  const people = await prisma.user.findMany({ where: { policeStationId: stationOf(user) }, select: { id: true, name: true } });
  const nameOf = (id: string | null) => people.find((person) => person.id === id)?.name ?? null;
  const entries = await prisma.auditLog.findMany({
    // A touched decoy is for the keeper of the audit log alone: here it would warn whoever touched it.
    where: { userId: { in: people.map(({ id }) => id) }, action: { not: 'TRIPWIRE_HIT' }, ...(before ? { seq: { lt: BigInt(before) } } : {}) },
    orderBy: { seq: 'desc' }, take: SHOWN,
    select: { seq: true, createdAt: true, userId: true, action: true, outcome: true, caseId: true, resourceType: true, resourceId: true, metadata: true, ipAddress: true },
  });
  return entries.map((entry) => {
    const account = entry.resourceType === 'user' ? nameOf(entry.resourceId) : null;
    // Written by this server from a fixed list, unlike the reason beside it.
    const change = account && (entry.metadata as { change?: unknown } | null)?.change;
    return {
      seq: entry.seq.toString(), at: entry.createdAt.toISOString(), officer: nameOf(entry.userId)!, action: entry.action, outcome: entry.outcome,
      aboutCase: entry.caseId !== null, account, change: typeof change === 'string' ? change : null, ipAddress: entry.ipAddress,
    };
  });
}
