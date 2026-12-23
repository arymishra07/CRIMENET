import { verifyWarrantOnLedger } from './ledger-client.service.js';
import { AppError } from '../types/app-error.js';
import { logAuditAction } from '../audit/audit.service.js';
import { alreadyAudited, describeDenial } from '../audit/denial-marks.js';
import prisma from '../lib/db.js';
import { WarrantStatus, type WarrantResource } from '../generated/prisma/client.js';

/**
 * Verify that the requesting user has an active, non-expired, ledger-proven
 * warrant for the requested resource on the given case.
 *
 * Throws AppError 403 if the warrant check fails.
 * Result is cached for 60 s via the ledger client.
 */
export async function requireWarrantAccess(
  caseId: string,
  resource: string,
  userId: string,
  requestId = 'system',
): Promise<void> {
  let result: { hasAccess: boolean; reason?: string };
  try {
    result = await verifyWarrantOnLedger(caseId, resource, userId);
  } catch (err: any) {
    // Ledger service unreachable — fail closed (deny access)
    throw AppError.forbidden(
      403,
      `Warrant verification unavailable for ${resource} on case ${caseId}. ` +
      `Contact your supervisor. (err: ${err.message})`,
    );
  }

  // The app's own record must agree: a revocation the ledger has not taken yet still ends access.
  if (result.hasAccess) {
    const live = await prisma.warrantAccess.findFirst({
      where: {
        caseId,
        resource: resource as WarrantResource,
        grantedToId: userId,
        status: WarrantStatus.APPROVED,
        revokedAt: null,
        OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
      },
      select: { id: true },
    });
    if (!live) result = { hasAccess: false, reason: 'No active warrant on record' };
  }

  if (!result.hasAccess) {
    const written = await logAuditAction({
      actorType: 'USER',
      userId,
      action: 'PERMISSION_DENIED',
      outcome: 'DENIED',
      requestId,
      resourceType: 'warrant',
      resourceId: caseId,
      caseId,
      metadata: { resource, reason: result.reason },
    }).then(() => true, () => false);
    const refusal = AppError.forbidden(
      403,
      `No active warrant for ${resource} on case ${caseId}. ` +
      `Reason: ${result.reason ?? 'not granted'}`,
    );
    // An entry that could not be written is left to the error handler to try again.
    if (written) alreadyAudited(refusal);
    else describeDenial(refusal, { resourceType: 'warrant', caseId, attempted: resource });
    throw refusal;
  }
}