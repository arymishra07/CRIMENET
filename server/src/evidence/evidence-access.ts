/**
 * Access checks on one evidence file that the route middleware cannot express.
 */
import prisma from '../lib/db.js';
import { AppError } from '../types/app-error.js';
import { resolveCaseAccess, type CaseUser } from '../auth/case-access.service.js';

/** The case an evidence file belongs to, for `requirePermission`. Unknown file: no case, refused. */
export async function caseIdOfEvidence(evidenceFileId: string): Promise<string | undefined> {
  const file = await prisma.evidenceFile.findUnique({ where: { id: evidenceFileId }, select: { caseId: true } });
  return file?.caseId;
}

/**
 * A viewer token outlives a revocation, and every tile hands out the next token, so access is
 * checked again on each page. Nothing is counted against a grant: the session was counted when it opened.
 */
export async function assertStillMayView(user: CaseUser, evidence: { id: string; caseId: string }): Promise<void> {
  if ((await resolveCaseAccess(user, evidence.caseId, 'read')).allowed) return;
  const grant = await prisma.accessGrant.findFirst({
    where: { userId: user.id, evidenceFileId: evidence.id, revokedAt: null, expiresAt: { gt: new Date() } },
    select: { id: true },
  });
  if (!grant) throw AppError.forbidden(403, 'Your access to this evidence has ended.');
}
