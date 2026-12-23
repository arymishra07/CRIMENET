/**
 * Exports of SENSITIVE and RESTRICTED cases: asked for by one officer and approved by another before anything is
 * built. The database refuses a package without that approval too. Rights are looked up again when the package is
 * built and when it is downloaded, because they can end in between.
 */
import { audit } from '../audit/audit.service.js';
import { resolveCaseAccess, type CaseUser } from '../auth/case-access.service.js';
import { assertMayStill, assertNotOwnWork, isOwnWork } from '../auth/own-work.js';
import { hasPermission, type Role } from '../auth/policy/index.js';
import type { SessionUser } from '../auth/session-user.js';
import { proofLabelOf } from '../evidence/what-file-is.js';
import type { CaseExport } from '../generated/prisma/client.js';
import prisma from '../lib/db.js';
import { loadProtection } from '../sensitive/protected-text.js';
import { AppError } from '../types/app-error.js';
import { cleaner } from './clean-text.js';
import { LEFT_OUT, PAGE_LEFT_OUT } from './copy-words.js';
import type { ExportPreview, ExportView } from './export.schemas.js';
import { findingsForExport } from './export-findings.service.js';
import { buildPackage, isRoutine, pickedFiles } from './package-build.js';
import { filesToExport, planFiles } from './package-plan.js';

const SAMPLE = 1500;
const OPEN = ['AWAITING_APPROVAL', 'BUILDING', 'COMPLETED'];
const CHANGED = 'This export has changed since you opened it. Load the list again.';

/** Ids and steps only. The reason stays with the request. */
const note = (record: Pick<CaseExport, 'id' | 'caseId'>, userId: string, step: string, outcome: 'SUCCESS' | 'DENIED' = 'SUCCESS') =>
  audit.record({
    action: 'EXPORT', actorType: 'USER', outcome, userId, caseId: record.caseId, resourceType: 'CaseExport', resourceId: record.id, metadata: { step },
  });

export async function exportOf(caseId: string, exportId: string): Promise<CaseExport> {
  const record = await prisma.caseExport.findFirst({ where: { id: exportId, caseId } });
  if (!record) throw AppError.notFound(404, 'No export with this ID in this case.');
  return record;
}

export async function requestExport(caseId: string, userId: string, evidenceIds: string[] | undefined, reason: string | undefined): Promise<CaseExport> {
  if (!reason) throw AppError.badRequest(400, 'This case is SENSITIVE or RESTRICTED. Give the reason under Export case on the page of the case. A second officer then has to approve the export.');
  // Fixed now, so that the approval is for these files and no later ones.
  const files = await filesToExport(caseId, evidenceIds?.length ? evidenceIds : null);
  if (files.length === 0) throw AppError.conflict(409, 'There are no files to export.');
  const record = await prisma.caseExport.create({
    data: { caseId, exportedById: userId, filters: { evidenceIds: files.map(({ id }) => id) }, status: 'AWAITING_APPROVAL', needsApproval: true, reason },
  });
  await note(record, userId, 'request');
  return record;
}

/** The officer who asked, as their account stands now and not as it stood when they asked. */
async function assertMayStillExport(userId: string, caseId: string): Promise<void> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, role: true, policeStationId: true, banned: true } });
  const allowed = user && !user.banned && user.role && hasPermission(user.role as Role, 'case', 'export')
    && (await resolveCaseAccess(user as CaseUser, caseId, 'export')).allowed;
  if (!allowed) throw AppError.conflict(409, 'The officer who asked for this export may no longer export this case. It cannot be approved.');
}

/** The route has checked that the approver may approve sensitive exports of this case. */
export async function approveExport(caseId: string, exportId: string, approver: SessionUser): Promise<CaseExport> {
  const record = await exportOf(caseId, exportId);
  if (isOwnWork(approver.id, [record.exportedById])) await note(record, approver.id, 'approval', 'DENIED');
  assertNotOwnWork(approver.id, [record.exportedById], 'You asked for this export, so somebody else has to approve it.');
  if (!record.needsApproval || record.status !== 'AWAITING_APPROVAL') throw AppError.conflict(409, CHANGED);
  await assertMayStillExport(record.exportedById, caseId);
  await assertMayStill(prisma, approver.id, 'case', 'exportSensitive');
  const { count } = await prisma.caseExport.updateMany({
    where: { id: exportId, status: 'AWAITING_APPROVAL', exportedById: { not: approver.id } },
    data: { status: 'BUILDING', approvedById: approver.id, approvedAt: new Date() },
  });
  if (count !== 1) throw AppError.conflict(409, CHANGED);
  await note(record, approver.id, 'approval');
  return buildPackage(await exportOf(caseId, exportId), approver.id);
}

/** Ends a request, also after its approval: the package can then not be downloaded any more. */
export async function closeExport(caseId: string, exportId: string, user: SessionUser, how: 'REFUSED' | 'WITHDRAWN', reason: string): Promise<void> {
  const record = await exportOf(caseId, exportId);
  const own = isOwnWork(user.id, [record.exportedById]);
  if (how === 'REFUSED') assertNotOwnWork(user.id, [record.exportedById], 'You asked for this export. Withdraw it instead.');
  if (how === 'WITHDRAWN' && !own) throw AppError.forbidden(403, 'Only the officer who asked for the export can withdraw it.');
  const { count } = await prisma.caseExport.updateMany({
    where: { id: exportId, needsApproval: true, status: { in: OPEN } },
    data: { status: how, closedById: user.id, closedAt: new Date(), closeReason: reason },
  });
  if (count !== 1) throw AppError.conflict(409, CHANGED);
  await note(record, user.id, how === 'REFUSED' ? 'refusal' : 'withdrawal');
}

type Rules = Pick<Awaited<ReturnType<typeof loadProtection>>, 'rulesHash'>;
/** Why this package may be handed to nobody now, or null. */
export function whyNobody(record: CaseExport, routine: boolean, { rulesHash }: Rules): string | null {
  if (record.status !== 'COMPLETED' || !record.storageKey) return 'No completed export with this ID in this case.';
  if (!record.redactionVersion) return 'This package was made before exports were redacted and holds the original files. Make a new export.';
  if (!routine && !record.approvedById) return 'The case is now SENSITIVE or RESTRICTED, and nobody approved this package. Ask for a new export.';
  if (record.rulesHash !== rulesHash) return 'Who is protected in this case, or how their names are looked for, has changed since this package was made. Make a new export.';
  return null;
}

/** Why the package may not be handed to this officer now, or null. Their right to export the case is checked by the route. */
function whyNot(record: CaseExport, userId: string, routine: boolean, rules: Rules): string | null {
  const problem = whyNobody(record, routine, rules);
  if (!problem && record.needsApproval && record.exportedById !== userId) return 'Only the officer whose request was approved can download this package.';
  return problem;
}

/** Where the package lies, once everything that made it allowed has been checked again. */
export async function packageToDownload(caseId: string, exportId: string, user: SessionUser): Promise<{ id: string; storageKey: string }> {
  const record = await exportOf(caseId, exportId);
  const reason = whyNot(record, user.id, await isRoutine(caseId), await loadProtection(caseId));
  if (reason === null) return { id: record.id, storageKey: record.storageKey! };
  if (record.status !== 'COMPLETED' || !record.storageKey) throw AppError.notFound(404, reason);
  await note(record, user.id, 'download', 'DENIED');
  throw AppError.conflict(409, reason);
}

export async function listExports(caseId: string, user: SessionUser): Promise<ExportView[]> {
  const [records, routine, protection, access] = await Promise.all([
    prisma.caseExport.findMany({ where: { caseId }, orderBy: { createdAt: 'desc' }, take: 50 }),
    isRoutine(caseId), loadProtection(caseId), resolveCaseAccess(user, caseId, 'exportSensitive'),
  ]);
  const people = await prisma.user.findMany({
    where: { id: { in: [...new Set(records.flatMap((r) => [r.exportedById, r.approvedById ?? [], r.closedById ?? []].flat()))] } }, select: { id: true, name: true },
  });
  const nameOf = (id: string | null) => (id ? (people.find((person) => person.id === id)?.name ?? 'Unknown') : null);
  const clean = cleaner(protection);
  const text = (value: string | null) => value && clean(value);
  const approver = access.allowed && hasPermission(user.role, 'case', 'exportSensitive');
  return records.map((record) => {
    const own = isOwnWork(user.id, [record.exportedById]);
    return {
      id: record.id, state: record.status, needsApproval: record.needsApproval, files: pickedFiles(record.filters)?.length ?? null,
      requestedBy: nameOf(record.exportedById)!, requestedAt: record.createdAt.toISOString(), reason: text(record.reason),
      approvedBy: nameOf(record.approvedById), approvedAt: record.approvedAt?.toISOString() ?? null,
      closedBy: nameOf(record.closedById), closeReason: text(record.closeReason), problem: text(record.errorMessage),
      onLedger: Boolean(record.ledgerAnchorId),
      mayApprove: approver && !own && record.status === 'AWAITING_APPROVAL',
      mayRefuse: approver && !own && record.needsApproval && OPEN.includes(record.status),
      mayWithdraw: own && record.needsApproval && OPEN.includes(record.status),
      whyNoDownload: whyNot(record, user.id, routine, protection),
    };
  });
}

/** What a package would hold, from the same code that builds it. Nothing is stored. */
export async function previewExport(caseId: string, asked: { evidenceIds?: string[]; exportId?: string }): Promise<ExportPreview> {
  const picked = asked.exportId ? pickedFiles((await exportOf(caseId, asked.exportId)).filters) : pickedFiles(asked);
  const protection = await loadProtection(caseId);
  const clean = cleaner(protection);
  const files = await planFiles(caseId, picked, protection, clean).catch((error: unknown) => {
    throw error instanceof AppError ? AppError.conflict(error.statusCode, clean(error.message)) : error;
  });
  const { findings, leftOut, failedChecks } = await findingsForExport(caseId, files, protection);
  return {
    needsApproval: !(await isRoutine(caseId)),
    hiddenNames: protection.names,
    comparisons: { count: findings.length, leftOut: leftOut.length, failedChecks: failedChecks.length },
    files: files.map(({ file, name, path, result }) => {
      const copy = 'copy' in result ? result.copy : null;
      return {
        id: file.id, name, path, fir: proofLabelOf(file),
        leftOut: 'leftOut' in result ? LEFT_OUT[result.leftOut] : null,
        pagesLeftOut: (copy?.pagesLeftOut ?? []).map(({ page, code }) => ({ page, reason: PAGE_LEFT_OUT[code] })),
        notCarriedOver: [...(copy?.notCarriedOver ?? [])],
        start: copy ? copy.text.slice(0, SAMPLE) : null,
      };
    }),
  };
}
