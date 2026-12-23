/** Incidents: opening and extending them, locking the file, and the two people who have to look before it is closed. */
import prisma from '../lib/db.js';
import { Prisma, type OutsideChange } from '../generated/prisma/client.js';
import { audit } from '../audit/audit.service.js';
import { resolveCaseAccess } from '../auth/case-access.service.js';
import { isOwnWork } from '../auth/own-work.js';
import { leadsStation } from '../auth/policy/index.js';
import type { SessionUser } from '../auth/session-user.js';
import { raiseSystemAlert } from '../insider/system-alert.js';
import { AppError } from '../types/app-error.js';
import type { Found } from './direct-access.schemas.js';
import type { Suspicion } from './suspicion.js';

export const lockFile = (evidenceFileId: string) =>
  prisma.evidenceFile.updateMany({ where: { id: evidenceFileId, changedOutsideAt: null }, data: { changedOutsideAt: new Date() } });

/** `news`: something happened since, so whoever looked before has to look again. */
export async function openOrExtend(suspicion: Suspicion, window: { from: Date | null; to: Date }, found: Found | null, news: boolean): Promise<void> {
  const open = await prisma.outsideChange.findFirst({ where: { subject: suspicion.subject, state: 'OPEN' } });
  if (open) {
    await prisma.outsideChange.update({
      where: { id: open.id },
      data: {
        windowTo: open.windowTo > window.to ? open.windowTo : window.to,
        ...(window.from && open.windowFrom && window.from < open.windowFrom ? { windowFrom: window.from } : {}),
        ...(found ? { found } : {}),
        ...(news ? { adminId: null, adminAt: null, adminNote: null, officerId: null, officerAt: null, officerNote: null } : {}),
      },
    });
  } else {
    try {
      await prisma.outsideChange.create({ data: { ...suspicion, windowFrom: window.from, windowTo: window.to, found: found ?? {} } });
    } catch (error) {
      // Opened by the other job in this moment.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return openOrExtend(suspicion, window, found, news);
      throw error;
    }
  }
  await raiseSystemAlert('OUTSIDE_CHANGE', suspicion.kind === 'FILE' || suspicion.kind === 'PROTECTION' ? 'CRITICAL' : 'HIGH', suspicion.subject, { about: suspicion.kind, caseId: suspicion.caseId });
}

export type LookAs = 'ADMINISTRATOR' | 'OFFICER';

/** The officer in charge is a station lead who answers for the case. Where no case is concerned, the auditor is the second pair of eyes. */
export async function mayLookAs(change: OutsideChange, user: SessionUser): Promise<LookAs | null> {
  if (change.state !== 'OPEN' || isOwnWork(user.id, [change.adminId, change.officerId])) return null;
  if (user.role === 'ADMIN') return change.adminId ? null : 'ADMINISTRATOR';
  if (change.officerId) return null;
  if (!change.caseId) return user.role === 'AUDIT_LOGGER' ? 'OFFICER' : null;
  return leadsStation(user.role) && (await resolveCaseAccess(user, change.caseId, 'approve')).allowed ? 'OFFICER' : null;
}

export const bothLooked = (change: OutsideChange) => change.adminId !== null && change.officerId !== null;

/** Closes it, if both have looked. The caller has made sure that nothing is wrong any more. The file is unlocked in the same step. */
export async function closeChange(id: string): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const change = await tx.outsideChange.findUniqueOrThrow({ where: { id } });
    if (change.state !== 'OPEN' || !bothLooked(change)) return;
    await tx.outsideChange.update({ where: { id }, data: { state: 'CLOSED', closedAt: new Date() } });
    if (change.evidenceFileId) await tx.evidenceFile.update({ where: { id: change.evidenceFileId }, data: { changedOutsideAt: null } });
  });
}

/** Writes down that somebody looked. Returns the incident as it stands then. */
export async function noteLook(id: string, user: SessionUser, note: string): Promise<OutsideChange> {
  const change = await prisma.outsideChange.findUnique({ where: { id } });
  if (!change) throw AppError.notFound(404, 'That change was not found.');
  const as = await mayLookAs(change, user);
  if (!as) {
    throw change.state === 'OPEN'
      ? AppError.forbidden(403, 'This has to be looked at by one administrator and one officer in charge, each for themselves.')
      : AppError.conflict(409, 'This is already closed.');
  }
  await audit.record({
    action: 'WRITE', actorType: 'USER', outcome: 'SUCCESS', userId: user.id, caseId: change.caseId ?? undefined,
    resourceType: 'outside_change', resourceId: id, metadata: { lookedAs: as },
  });
  const now = new Date();
  // Only if nothing new was found since it was read: what was not seen was not looked at.
  const { count } = await prisma.outsideChange.updateMany({
    where: { id, state: 'OPEN', windowTo: change.windowTo, ...(as === 'ADMINISTRATOR' ? { adminId: null } : { officerId: null }) },
    data: as === 'ADMINISTRATOR' ? { adminId: user.id, adminAt: now, adminNote: note } : { officerId: user.id, officerAt: now, officerNote: note },
  });
  if (count === 0) throw AppError.conflict(409, 'Something new was found in the meantime. Read it again.');
  return prisma.outsideChange.findUniqueOrThrow({ where: { id } });
}
