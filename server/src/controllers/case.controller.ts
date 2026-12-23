import { parsePagination } from '../validations/pagination.validation.js';
import type { Request, Response } from 'express';
import { caseRepository } from '../repositories/case.repository.js';
import { createCaseBodySchema, updateCaseBodySchema, refusedEdit, type CaseStatus } from '../validations/case.validation.js';
import { AppResponse } from '../types/app-response.js';
import { AppError } from '../types/app-error.js';
import { buildCaseScope } from '../auth/case-access.service.js';
import { assertReadBack, attachToCase, recordAttached } from '../evidence/fir-attach.js';
import { resolveEvidenceAccess } from '../access/access-grant.service.js';
import { logAuditAction } from '../audit/audit.service.js';
import { requestZoneRefresh } from '../graph/request-projection.js';
import prisma from '../lib/db.js';
import type { Prisma } from '../generated/prisma/client.js';
import { leadsStation, type Role } from '../auth/policy/index.js';
import { casesWithProtected } from '../people/people.access.js';
import { hideInAnswer } from '../sensitive/protected-text.js';
import { protectVictims, recordProgramMarks, lockPeopleOf } from '../sensitive/protection-marks.js';
import { shownNames } from '../sensitive/shown-names.js';
import { LABELS } from '../sensitive/still-named.js';
import { z } from 'zod';

function getSessionUser(req: Request) {
  const s = req.session?.user as Record<string, unknown> | undefined;
  return {
    id: s?.['id'] as string,
    role: s?.['role'] as Role,
    policeStationId: s?.['policeStationId'] as string | undefined,
  };
}

async function knownSections(asked: string[]): Promise<string[]> {
  const ids = [...new Set(asked)];
  if (ids.length > 0 && (await prisma.offenceSection.count({ where: { id: { in: ids }, isActive: true } })) !== ids.length) {
    throw AppError.badRequest(400, 'Unknown offence section.');
  }
  return ids;
}

export async function createCase(req: Request, res: Response): Promise<void> {
  const { offenceSectionIds = [], readBack, fir, ...body } = createCaseBodySchema.parse(req.body);
  const user = getSessionUser(req);

  // Everybody registers cases for their own station only. A supervisor without a station names one.
  const bound = user.role !== 'SUPERVISOR' || !!user.policeStationId;
  if (bound && body.policeStationId !== user.policeStationId) {
    throw AppError.forbidden(403, 'You can only create cases for your own police station.');
  }

  const station = await prisma.policeStation.findUnique({ where: { id: body.policeStationId }, select: { id: true } });
  if (!station) throw AppError.badRequest(400, 'Police station not found.');

  const sectionIds = await knownSections(offenceSectionIds);

  // The values came out of a file, so the officer has to be allowed to see that file.
  if (fir) await assertReadBack(user.id, fir, readBack?.evidenceFileId);
  else if (readBack) await resolveEvidenceAccess(user, readBack.evidenceFileId, 'VIEW', { spendView: false });

  // The officer who registers the case is assigned to it; without this an inspector
  // could not open what they had just created.
  const data = {
    ...body,
    offenceSectionId: sectionIds[0],
    offenceSections: { create: sectionIds.map((offenceSectionId) => ({ offenceSectionId, addedById: user.id })) },
    assignments: { create: { userId: user.id, role: 'OWNER' as const, grantedById: user.id } },
  };
  let newCase;
  if (fir) {
    // The case and its FIR come into being together, or neither does.
    const made = await prisma.$transaction(async (tx) => {
      const created = await tx.case.create({ data });
      return { created, file: await attachToCase(tx, user.id, fir.intakeId, created.id) };
    });
    newCase = made.created;
    await recordAttached(user.id, fir.intakeId, newCase.id, made.file.uploadedAt);
  } else {
    newCase = await caseRepository.create(data);
  }
  await logAuditAction({
    userId: user.id,
    action: 'CASE_CREATE',
    caseId: newCase.id,
    resourceType: 'case',
    resourceId: newCase.id,
    ...((readBack || fir) && {
      metadata: {
        ...(readBack && { readFromEvidenceId: readBack.evidenceFileId, confirmed: readBack.confirmed }),
        ...(fir && { firEvidenceId: fir.intakeId, filledInByHand: fir.filledInByHand }),
      },
    }),
  });
  await requestZoneRefresh();
  AppResponse.created(res, 'Case created successfully.', newCase);
}

/** A list row: the case, its station and the officers currently assigned to it. */
function caseListSelect() {
  return {
    id: true,
    firNumber: true,
    firYear: true,
    policeStationId: true,
    offenseType: true,
    narrative: true,
    status: true,
    classification: true,
    legalHold: true,
    occurredAt: true,
    registeredAt: true,
    createdAt: true,
    updatedAt: true,
    policeStation: { select: { id: true, name: true } },
    assignments: {
      where: { revokedAt: null, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
      select: { role: true, user: { select: { id: true, name: true } } },
    },
  } satisfies Prisma.CaseSelect;
}

export async function getCases(req: Request, res: Response): Promise<void> {
  const user = getSessionUser(req);
  const { page, pageSize } = parsePagination(req.query);
  const scopeWhere = await buildCaseScope(user);
  const result = await caseRepository.findPaginated(
    scopeWhere as any,
    page,
    pageSize,
    [{ updatedAt: 'desc' }, { id: 'asc' }],
    caseListSelect(),
  );
  // The narrative of a case names people. A name opened for one case is not shown in a list of many.
  const rows = result.data as unknown as Array<{ id: string }>;
  const some = await casesWithProtected(rows.map((row) => row.id));
  const data = await Promise.all(rows.map((row) => (some.has(row.id) ? hideInAnswer(row.id, row) : row)));
  AppResponse.ok(res, 'Cases fetched successfully.', { ...result, data });
}

export async function getCase(req: Request, res: Response): Promise<void> {
  const id = req.params.id as string;
  // Case access is already checked by requirePermission caseResolver in the route.
  const c = await caseRepository.findById(id);
  if (!c) throw AppError.notFound(404, `Case ${id} not found.`);
  AppResponse.ok(res, 'Case fetched successfully.', await hideInAnswer(id, c, await shownNames(req, id)));
}

/** What the map scores are worked out from. */
const ON_THE_MAP = ['latitude', 'longitude', 'offenseType', 'occurredAt', 'policeStationId'];

export async function updateCase(req: Request, res: Response): Promise<void> {
  const id = req.params.id as string;
  const { offenceSectionIds, ...body } = updateCaseBodySchema.parse(req.body);
  const user = getSessionUser(req);

  const existingCase = await caseRepository.findById(id);
  if (!existingCase) throw AppError.notFound(404, `Case ${id} not found.`);

  if (!leadsStation(user.role) && body.policeStationId && body.policeStationId !== user.policeStationId) {
    throw AppError.forbidden(403, 'You cannot reassign a case to another police station.');
  }

  const refused = refusedEdit((existingCase as { status: CaseStatus }).status, body.status);
  if (refused === 'archived') throw AppError.conflict(409, 'This case is archived and cannot be changed.');
  if (refused === 'archive-by-edit') {
    throw AppError.badRequest(400, 'Use the archive action to archive a case. It needs permission and a reason.');
  }

  // The narrative as this officer sees it may have stand-ins in it. Saved back, they would replace the names for good.
  if (body.narrative && body.narrative.search(LABELS) >= 0) {
    throw AppError.badRequest(400, 'The narrative holds a stand-in for a protected name. Show the name first, then change the text.');
  }
  if (offenceSectionIds) await changeSections(id, await knownSections(offenceSectionIds), user.id);

  const updatedCase = await caseRepository.update(id, body);
  if (ON_THE_MAP.some((field) => field in body)) await requestZoneRefresh();
  AppResponse.ok(res, 'Case updated successfully.', await hideInAnswer(id, updatedCase, await shownNames(req, id)));
}

/** The first section is the main one. With a sexual offence among them the victims are protected at once; no section less ever takes that away. */
async function changeSections(caseId: string, ids: string[], userId: string): Promise<void> {
  const { before, marks } = await prisma.$transaction(async (tx) => {
    await lockPeopleOf(tx, caseId);
    const rows = await tx.offenceSectionOnCase.findMany({ where: { caseId }, select: { offenceSectionId: true } });
    const held = rows.map((row) => row.offenceSectionId);
    await tx.offenceSectionOnCase.deleteMany({ where: { caseId, offenceSectionId: { in: held.filter((id) => !ids.includes(id)) } } });
    await tx.offenceSectionOnCase.createMany({ data: ids.filter((id) => !held.includes(id)).map((offenceSectionId) => ({ caseId, offenceSectionId, addedById: userId })) });
    await tx.case.update({ where: { id: caseId }, data: { offenceSectionId: ids[0] ?? null } });
    return { before: held, marks: await protectVictims(tx, caseId) };
  });
  await logAuditAction({
    userId, action: 'CASE_UPDATE', caseId, resourceType: 'case', resourceId: caseId, before: { offenceSectionIds: before }, after: { offenceSectionIds: ids },
  });
  await recordProgramMarks(marks);
}

const archiveBodySchema = z.object({
  reason: z.string().min(1, 'A reason for archiving is required').max(2000),
});

export async function archiveCase(req: Request, res: Response): Promise<void> {
  const id = req.params.id as string;
  const { reason } = archiveBodySchema.parse(req.body);

  const existingCase = await caseRepository.findById(id);
  if (!existingCase) throw AppError.notFound(404, `Case ${id} not found.`);

  if ((existingCase as any).legalHold) {
    throw AppError.badRequest(400, 'Case is under legal hold and cannot be archived.');
  }

  if ((existingCase as any).status === 'ARCHIVED') {
    throw AppError.badRequest(400, 'Case is already archived.');
  }

  await caseRepository.update(id, { status: 'ARCHIVED' } as any);
  AppResponse.ok(res, 'Case archived.', { id, reason });
}
