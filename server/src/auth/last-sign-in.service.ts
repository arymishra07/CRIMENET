/**
 * The sign-in before the present one, shown to its owner after signing in, and what follows when it
 * was not them: every other session ends, the audit cell gets an alert, and the station's lead and
 * cyber security head find the entry in the station's audit log. There is no message service, so nobody is called.
 */
import prisma from '../lib/db.js';
import { audit } from '../audit/audit.service.js';
import { env } from '../env.js';
import { STATION_LEADS } from './policy/index.js';

/** A session and its entry in the log are written a moment apart. */
const A_MOMENT_MS = 10_000;

interface PresentSession {
  id: string;
  createdAt: Date | string;
}

export async function lastSignIn(userId: string, session: PresentSession) {
  const entries = await prisma.auditLog.findMany({
    where: { userId, action: 'LOGIN', createdAt: { lt: new Date(new Date(session.createdAt).getTime() + A_MOMENT_MS) } },
    orderBy: { createdAt: 'desc' },
    take: 3,
    select: { id: true, createdAt: true, ipAddress: true, metadata: true },
  });
  // Setting up the second factor replaces the session; the newest entry is this sign-in then as well.
  const own = entries.findIndex(({ metadata }) => (metadata as { sessionId?: string } | null)?.sessionId === session.id);
  const entry = entries[Math.max(own, 0) + 1];
  if (!entry) return null;
  // Behind a proxy that is not named in the settings, every sign-in has the address of that proxy.
  const address = env.TRUST_PROXY ? (entry.ipAddress?.replace(/^::ffff:/, '') ?? null) : null;
  return { id: entry.id, at: entry.createdAt, address };
}

export async function reportNotMe(user: { id: string; policeStationId?: string | null }, session: PresentSession): Promise<{ sessionsEnded: number }> {
  const last = await lastSignIn(user.id, session);
  const others = { userId: user.id, id: { not: session.id } };
  const sessionsEnded = await prisma.session.count({ where: others });
  const lead = user.policeStationId
    ? await prisma.user.findFirst({
        where: { role: { in: [...STATION_LEADS] }, policeStationId: user.policeStationId, banned: false, id: { not: user.id } },
        orderBy: { createdAt: 'asc' },
        select: { id: true },
      })
    : null;
  const facts = { signInAt: last ? new Date(last.at).toISOString() : null, address: last?.address ?? null, sessionsEnded };

  // Written first: if it cannot be recorded, it does not happen.
  await audit.record({
    action: 'USER_UPDATE', actorType: 'USER', outcome: 'SUCCESS', userId: user.id, resourceType: 'user', resourceId: user.id,
    metadata: { change: 'reported a sign-in as not their own', ...facts },
  });
  await prisma.session.deleteMany({ where: others });
  const kind = 'SIGN_IN_NOT_MINE';
  const open = await prisma.securityAlert.findFirst({ where: { userId: user.id, kind, status: { not: 'CLOSED' } }, select: { id: true } });
  if (!open) {
    await prisma.securityAlert.create({ data: { userId: user.id, kind, severity: 'HIGH', evidence: { ...facts, notifiedSupervisorId: lead?.id ?? null } } });
  }
  return { sessionsEnded };
}
