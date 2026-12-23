/**
 * Emergency access (break-glass).
 *
 * Opens only after the officer's urgent access request for the case has passed its deadline
 * unanswered. It lasts four hours, allows viewing only, is audited and alerted at once, and a
 * supervisor or the station head has to record a verdict within 24 hours or it is flagged.
 */
import prisma from '../lib/db.js';
import { AppError } from '../types/app-error.js';
import { logAuditAction } from '../audit/audit.service.js';
import { resolveCaseAccess, type CaseUser } from '../auth/case-access.service.js';
import { assertMayStill, assertNotOwnWork } from '../auth/own-work.js';
import { leadsStation, STATION_LEADS } from '../auth/policy/index.js';

export const BREAK_GLASS_MS = 4 * 60 * 60 * 1000;
export const REVIEW_DUE_MS = 24 * 60 * 60 * 1000;

type Verdict = 'LEGITIMATE' | 'QUESTIONABLE' | 'ESCALATE';

export async function invokeBreakGlass(user: CaseUser, caseId: string, reason: string) {
  // Also answers 404 for a case that does not exist.
  const current = await resolveCaseAccess(user, caseId, 'read');
  if (current.allowed) throw AppError.conflict(409, 'You can already view this case');

  const unanswered = await prisma.accessRequest.findFirst({
    where: {
      requesterId: user.id,
      urgency: 'URGENT',
      status: { in: ['PENDING', 'IN_REVIEW'] },
      slaDueAt: { lt: new Date() },
      items: { some: { evidenceFile: { caseId } } },
    },
    select: { id: true },
  });
  if (!unanswered) {
    throw AppError.forbidden(
      403,
      'Emergency access opens only when your urgent request for this case is past its deadline and unanswered',
    );
  }

  const target = await prisma.case.findUniqueOrThrow({ where: { id: caseId }, select: { policeStationId: true } });
  const supervisor = await prisma.user.findFirst({
    where: { role: { in: STATION_LEADS }, banned: false, policeStationId: target.policeStationId, id: { not: user.id } },
    select: { id: true },
    orderBy: { createdAt: 'asc' },
  });
  const expiresAt = new Date(Date.now() + BREAK_GLASS_MS);

  // No audit record, no access.
  await logAuditAction({
    userId: user.id,
    action: 'ACCESS_BREAK_GLASS',
    resourceType: 'case',
    resourceId: caseId,
    metadata: { requestId: unanswered.id, expiresAt: expiresAt.toISOString() },
  });

  return prisma.$transaction(async (tx) => {
    const grant = await tx.breakGlassGrant.create({
      data: { userId: user.id, caseId, reason, expiresAt, notifiedSupervisorId: supervisor?.id ?? null },
      select: { id: true, expiresAt: true, notifiedSupervisorId: true },
    });
    await tx.securityAlert.create({
      data: {
        userId: user.id,
        kind: 'BREAK_GLASS',
        severity: 'HIGH',
        evidence: { grantId: grant.id, caseId, notifiedSupervisorId: grant.notifiedSupervisorId },
      },
    });
    return grant;
  });
}

/** Whoever leads the station sees the emergency access taken on their station's cases; the audit cell sees all. */
export async function listBreakGlass(viewer: CaseUser) {
  if (!leadsStation(viewer.role) && viewer.role !== 'AUDIT_LOGGER') {
    throw AppError.forbidden(403, 'Only supervisors, the station head and the audit cell review emergency access');
  }
  const rows = await prisma.breakGlassGrant.findMany({
    where: leadsStation(viewer.role) ? { case: { policeStationId: viewer.policeStationId ?? '__none__' } } : {},
    orderBy: { createdAt: 'desc' },
    take: 100,
    include: {
      user: { select: { name: true, policeStation: { select: { name: true } } } },
      case: { select: { firNumber: true, firYear: true, classification: true } },
    },
  });
  const due = Date.now() - REVIEW_DUE_MS;
  return rows.map((row) => ({
    id: row.id,
    reason: row.reason,
    createdAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
    reviewedAt: row.reviewedAt?.toISOString() ?? null,
    reviewVerdict: row.reviewVerdict,
    overdue: !row.reviewedAt && row.createdAt.getTime() < due,
    officer: { name: row.user.name, stationName: row.user.policeStation?.name ?? null },
    case: row.case,
  }));
}

export async function reviewBreakGlass(reviewer: CaseUser, grantId: string, verdict: Verdict, reason: string) {
  if (!leadsStation(reviewer.role)) throw AppError.forbidden(403, 'Only a supervisor or the station head can give a verdict');

  const grant = await prisma.breakGlassGrant.findUnique({
    where: { id: grantId },
    select: { userId: true, caseId: true, case: { select: { policeStationId: true } } },
  });
  // Another station's grant is reported as missing, so its existence is not revealed.
  if (!grant || grant.case.policeStationId !== reviewer.policeStationId) {
    throw AppError.notFound(404, 'Emergency access record not found');
  }
  assertNotOwnWork(reviewer.id, [grant.userId], 'You cannot review your own emergency access');
  // The grant that only those who lead a station hold; an inspector may write access requests as well.
  await assertMayStill(prisma, reviewer.id, 'accessGrant', 'write');

  const { count } = await prisma.breakGlassGrant.updateMany({
    where: { id: grantId, reviewedAt: null },
    data: { reviewedAt: new Date(), reviewedById: reviewer.id, reviewVerdict: verdict, reviewReason: reason },
  });
  if (count === 0) throw AppError.conflict(409, 'This emergency access has already been reviewed');

  await logAuditAction({
    userId: reviewer.id,
    action: 'ACCESS_DECIDED',
    resourceType: 'break_glass',
    resourceId: grantId,
    metadata: { verdict, caseId: grant.caseId },
  });
  if (verdict === 'ESCALATE') {
    await prisma.securityAlert.create({
      data: {
        userId: grant.userId,
        kind: 'BREAK_GLASS_ESCALATED',
        severity: 'CRITICAL',
        evidence: { grantId, caseId: grant.caseId },
      },
    });
  }
}

/** Raises one alert for each emergency access that nobody reviewed within a day. */
export async function flagUnreviewedBreakGlass(now = new Date()): Promise<number> {
  const late = await prisma.breakGlassGrant.findMany({
    where: { reviewedAt: null, flaggedAt: null, createdAt: { lt: new Date(now.getTime() - REVIEW_DUE_MS) } },
    select: { id: true, userId: true, caseId: true },
  });
  let flagged = 0;
  for (const grant of late) {
    const { count } = await prisma.breakGlassGrant.updateMany({
      where: { id: grant.id, flaggedAt: null },
      data: { flaggedAt: now },
    });
    if (count === 0) continue;
    await prisma.securityAlert.create({
      data: {
        userId: grant.userId,
        kind: 'BREAK_GLASS_UNREVIEWED',
        severity: 'HIGH',
        evidence: { grantId: grant.id, caseId: grant.caseId },
      },
    });
    flagged += 1;
  }
  return flagged;
}
