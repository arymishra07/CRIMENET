/**
 * Who works on a case. An assignment opens the case to an officer and, for investigators,
 * lets them decide requests for its files, so only officers of the case's own station can
 * be added and the case is never left without an owner.
 */
import prisma from '../lib/db.js';
import { AppError } from '../types/app-error.js';
import { CASE_ROLES, Role } from '../auth/policy/index.js';
import type { Prisma } from '../generated/prisma/client.js';

export const TEAM_ROLES = ['OWNER', 'CO_INVESTIGATOR', 'VIEWER'] as const;
export type TeamRole = (typeof TEAM_ROLES)[number];

/** An UPLOADER is assigned to hand files in, and is not made a member by it. */
const STAFF_ROLES: Role[] = [...CASE_ROLES, Role.UPLOADER];

const current = (): Prisma.CaseAssignmentWhereInput => ({
  revokedAt: null,
  OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
});

async function stationOf(caseId: string): Promise<string> {
  const found = await prisma.case.findUnique({ where: { id: caseId }, select: { policeStationId: true } });
  if (!found) throw AppError.notFound(404, 'Case not found');
  return found.policeStationId;
}

/** Officers of the case's station who are not on it yet. */
export async function listCandidates(caseId: string) {
  const policeStationId = await stationOf(caseId);
  const onTeam = await prisma.caseAssignment.findMany({ where: { caseId, ...current() }, select: { userId: true } });
  return prisma.user.findMany({
    where: {
      policeStationId,
      banned: false,
      role: { in: STAFF_ROLES },
      id: { notIn: onTeam.map((a) => a.userId) },
    },
    select: { id: true, name: true, role: true },
    orderBy: { name: 'asc' },
    take: 200,
  });
}

export async function addMember(caseId: string, userId: string, role: TeamRole, grantedById: string): Promise<void> {
  const policeStationId = await stationOf(caseId);
  const officer = await prisma.user.findFirst({
    where: { id: userId, policeStationId, banned: false, role: { in: STAFF_ROLES } },
    select: { id: true, role: true },
  });
  if (!officer) throw AppError.badRequest(400, 'Only an active officer of this station can be added.');

  const existing = await prisma.caseAssignment.findFirst({ where: { caseId, userId, ...current() } });
  if (existing) throw AppError.conflict(409, 'This officer is already on the case.');

  // One row per officer and case: someone taken off earlier gets the same row back.
  const assignment = { role: officer.role === 'UPLOADER' ? ('UPLOAD_ONLY' as const) : role, grantedById, revokedAt: null, expiresAt: null };
  await prisma.caseAssignment.upsert({
    where: { caseId_userId: { caseId, userId } },
    update: assignment,
    create: { caseId, userId, ...assignment },
  });
}

export async function removeMember(caseId: string, userId: string): Promise<void> {
  const member = await prisma.caseAssignment.findFirst({ where: { caseId, userId, ...current() } });
  if (!member) throw AppError.notFound(404, 'This officer is not on the case.');

  if (member.role === 'OWNER') {
    const owners = await prisma.caseAssignment.count({ where: { caseId, role: 'OWNER', ...current() } });
    if (owners <= 1) throw AppError.conflict(409, 'A case keeps at least one owner. Add another owner first.');
  }
  await prisma.caseAssignment.update({ where: { id: member.id }, data: { revokedAt: new Date() } });
}
