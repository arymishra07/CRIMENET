/**
 * X1 Access Grant Service — THE enforcement function.
 *
 * resolveEvidenceAccess(user, evidenceId, level) is called by every
 * evidence endpoint (download, preview, details) before serving data.
 * It returns a grant record or throws 403.
 *
 * buildEvidenceScope(user) returns a Prisma where-clause that limits
 * queries to evidence the user is entitled to see.
 */
import prisma from '../lib/db.js';
import { AppError } from '../types/app-error.js';
import { env } from '../env.js';
import { logAuditAction } from '../audit/audit.service.js';
import { alreadyAudited } from '../audit/denial-marks.js';
import type { CaseUser } from '../auth/case-access.service.js';
import { resolveCaseAccess } from '../auth/case-access.service.js';
import { CASE_ROLES, leadsStation } from '../auth/policy/index.js';

export type AccessLevel = 'VIEW' | 'DOWNLOAD';

export interface EvidenceAccessResult {
  allowed: boolean;
  via: 'case-assignment' | 'access-grant' | 'break-glass' | 'denied';
  grantId?: string;
}

/**
 * Core enforcement function. Called on every evidence read.
 * Throws AppError.forbidden(403) when access is denied.
 */
export async function resolveEvidenceAccess(
  user: CaseUser,
  evidenceFileId: string,
  level: AccessLevel,
  /** False for a request that shows none of the file's content, so it costs no view. */
  { spendView = true }: { spendView?: boolean } = {},
): Promise<EvidenceAccessResult> {
  // 1. Fetch the evidence file and its case
  const file = await prisma.evidenceFile.findUnique({
    where: { id: evidenceFileId },
    select: { id: true, caseId: true },
  });
  if (!file) throw AppError.notFound(404, 'Evidence not found');

  // 2. Check if user has case-level access (assigned case). Downloading is asked for by name, so that
  //    a view-only assignment or emergency access cannot take a copy.
  const caseAccess = await resolveCaseAccess(user, file.caseId, level === 'DOWNLOAD' ? 'download' : 'read');
  // Being on the case is not enough to take a copy of SENSITIVE or RESTRICTED evidence: that needs an
  // approved grant. A case whose class cannot be read is treated the same way.
  const needsApproval = level === 'DOWNLOAD' && caseAccess.allowed && !(await isRoutine(file.caseId));
  if (caseAccess.allowed && !needsApproval) {
    await logAuditAction({
      userId: user.id,
      action: level === 'DOWNLOAD' ? 'EVIDENCE_DOWNLOAD' : 'EVIDENCE_VIEW',
      resourceType: 'evidence',
      resourceId: evidenceFileId,
      metadata: { via: caseAccess.via, caseId: file.caseId },
    });
    return { allowed: true, via: caseAccess.via === 'break-glass' ? 'break-glass' : 'case-assignment' };
  }

  // 3. Check for an active AccessGrant. One given to an earlier role opens nothing for a role without cases.
  const grant = !CASE_ROLES.includes(user.role) ? null : await prisma.accessGrant.findFirst({
    where: {
      userId: user.id,
      evidenceFileId,
      revokedAt: null,
      expiresAt: { gt: new Date() },
      // For DOWNLOAD requests, the grant level must be DOWNLOAD
      level: level === 'DOWNLOAD' ? 'DOWNLOAD' : { in: ['VIEW', 'DOWNLOAD'] },
    },
    orderBy: { expiresAt: 'desc' },
  });

  if (grant) {
    // Check usage limits
    if (level === 'DOWNLOAD' && grant.downloadCount >= grant.maxDownloads) {
      throw AppError.forbidden(403, 'Download limit exceeded for this grant. Request a new access grant.');
    }
    if (level === 'VIEW' && grant.viewCount >= grant.maxViews) {
      throw AppError.forbidden(403, 'View limit exceeded for this grant.');
    }

    // Increment the appropriate counter
    if (level === 'DOWNLOAD') {
      await prisma.accessGrant.update({ where: { id: grant.id }, data: { downloadCount: { increment: 1 } } });
    } else if (spendView) {
      await prisma.accessGrant.update({ where: { id: grant.id }, data: { viewCount: { increment: 1 } } });
    }

    await logAuditAction({
      userId: user.id,
      action: level === 'DOWNLOAD' ? 'EVIDENCE_DOWNLOAD' : 'EVIDENCE_VIEW',
      resourceType: 'evidence',
      resourceId: evidenceFileId,
      metadata: { via: 'access-grant', grantId: grant.id },
    });

    return { allowed: true, via: 'access-grant', grantId: grant.id };
  }

  // 4. Denied — log and throw
  await logAuditAction({
    userId: user.id,
    action: 'PERMISSION_DENIED',
    resourceType: 'evidence',
    resourceId: evidenceFileId,
    caseId: file.caseId,
    metadata: { requestedLevel: level, reason: needsApproval ? 'approval-required' : 'no-grant' },
  });

  throw alreadyAudited(AppError.forbidden(403, needsApproval
    ? 'Downloading SENSITIVE or RESTRICTED evidence needs an approved download request. Submit one via POST /api/access-requests.'
    : 'You do not have access to this evidence. Submit an access request via POST /api/access-requests.'
  ));
}

async function isRoutine(caseId: string): Promise<boolean> {
  const found = await prisma.case.findUnique({ where: { id: caseId }, select: { classification: true } });
  return found?.classification === 'ROUTINE';
}

/**
 * Returns a Prisma `where` clause that scopes evidence queries to files
 * the user is authorized to see (via case assignment OR active grants).
 * Used in search, RAG, graph, face search to filter results.
 */
export async function buildEvidenceScope(user: CaseUser): Promise<Record<string, unknown>> {
  // Get accessible case IDs (from case-access service logic)
  const { buildCaseScope } = await import('../auth/case-access.service.js');
  const caseWhere = await buildCaseScope(user);
  if (!CASE_ROLES.includes(user.role)) return { case: caseWhere };

  // Get granted evidence IDs
  const activeGrants = await prisma.accessGrant.findMany({
    where: {
      userId: user.id,
      revokedAt: null,
      expiresAt: { gt: new Date() },
    },
    select: { evidenceFileId: true },
  });
  const grantedEvidenceIds = activeGrants
    .map(g => g.evidenceFileId)
    .filter((id): id is string => id !== null);

  if (grantedEvidenceIds.length === 0) {
    // No extra grants — just case scope
    return { case: caseWhere };
  }

  return {
    OR: [
      { case: caseWhere },
      { id: { in: grantedEvidenceIds } },
    ],
  };
}

/** The holder, an ADMIN, who leads the originating station, or the originating case's OWNER. */
async function mayRevoke(revoker: CaseUser, holderId: string, caseId: string | null): Promise<boolean> {
  if (revoker.id === holderId || revoker.role === 'ADMIN') return true;
  if (!caseId) return false;

  if (leadsStation(revoker.role) && revoker.policeStationId) {
    const found = await prisma.case.findUnique({ where: { id: caseId }, select: { policeStationId: true } });
    if (found?.policeStationId === revoker.policeStationId) return true;
  }
  const owner = await prisma.caseAssignment.findFirst({
    where: { caseId, userId: revoker.id, role: 'OWNER', revokedAt: null, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
    select: { id: true },
  });
  return Boolean(owner);
}

export async function revokeGrant(
  grantId: string,
  revoker: CaseUser,
  reason?: string,
): Promise<void> {
  const grant = await prisma.accessGrant.findUniqueOrThrow({
    where: { id: grantId },
    include: { evidenceFile: { select: { caseId: true } } },
  });
  const caseId = grant.caseId ?? grant.evidenceFile?.caseId ?? null;

  if (!(await mayRevoke(revoker, grant.userId, caseId))) {
    await logAuditAction({
      userId: revoker.id,
      action: 'PERMISSION_DENIED',
      resourceType: 'access_grant',
      resourceId: grantId,
      metadata: { reason: 'revoke-not-allowed' },
    });
    throw alreadyAudited(AppError.forbidden(403, 'Only the grant holder, the originating case owner, its station supervisor or an administrator can revoke this grant.'));
  }
  if (grant.revokedAt) {
    throw AppError.conflict(409, 'Grant is already revoked');
  }

  await prisma.accessGrant.update({
    where: { id: grantId },
    data: { revokedAt: new Date(), revokedById: revoker.id },
  });

  await logAuditAction({
    userId: revoker.id,
    action: 'ACCESS_GRANT_REVOKED',
    resourceType: 'access_grant',
    resourceId: grantId,
    metadata: { reason, targetUserId: grant.userId },
  });
}
