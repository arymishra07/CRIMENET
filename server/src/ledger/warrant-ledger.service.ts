/**
 * Keeps the ledger's copy of a warrant in step with the app database. The warrant check asks the
 * ledger, so neither a grant nor a revocation may be reported as done when it did not get there.
 */
import prisma from '../lib/db.js';
import { AppError } from '../types/app-error.js';
import { logger } from '../utils/logger.js';
import { WarrantStatus, type WarrantResource } from '../generated/prisma/client.js';
import {
  grantWarrantOnLedger,
  invalidateWarrantCache,
  revokeWarrantOnLedger,
  verifyWarrantOnLedger,
} from './ledger-client.service.js';

type Grant = Parameters<typeof grantWarrantOnLedger>[0];

/** Returns the ledger's own id for the grant. */
export async function grantOnLedger(grant: Grant): Promise<string> {
  try {
    return (await grantWarrantOnLedger(grant)).id;
  } catch (err) {
    logger.error(err, '[warrant] the ledger did not take the grant');
    throw AppError.serviceUnavailable(503, 'The warrant ledger did not record the grant, so nothing was approved. Try again.');
  }
}

/** Undoes a grant whose approval could not be saved. The database check already refuses it. */
export async function withdrawGrant(ledgerGrantId: string): Promise<void> {
  await revokeWarrantOnLedger(ledgerGrantId).catch((err) =>
    logger.error({ err, ledgerGrantId }, '[warrant] an unused ledger grant could not be withdrawn'),
  );
}

export interface GrantedAccess {
  id: string;
  caseId: string;
  resource: WarrantResource;
  grantedToId: string;
  ledgerGrantId: string | null;
}

/** Ends what the ledger holds for one revoked warrant, or throws 503 so it can be tried again. */
export async function revokeOnLedger(access: GrantedAccess): Promise<void> {
  const { caseId, resource, grantedToId } = access;
  try {
    if (access.ledgerGrantId) await revokeWarrantOnLedger(access.ledgerGrantId);

    // Another warrant for the same officer and case may still be running: leave its grant alone.
    const other = await prisma.warrantAccess.findFirst({
      where: {
        id: { not: access.id },
        caseId,
        resource,
        grantedToId,
        status: WarrantStatus.APPROVED,
        OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
      },
      select: { id: true },
    });
    if (other) return;

    // A grant made before its id was kept, or twice by a retried request, is still active there.
    for (let attempt = 0; attempt < 5; attempt++) {
      invalidateWarrantCache(caseId, resource, grantedToId);
      const held = await verifyWarrantOnLedger(caseId, resource, grantedToId);
      if (!held.hasAccess || !held.warrantId) return;
      await revokeWarrantOnLedger(held.warrantId);
    }
    throw new Error('the ledger still reports an active grant');
  } catch (err) {
    logger.error(err, '[warrant] revocation not confirmed by the ledger');
    throw AppError.serviceUnavailable(
      503,
      'Access is stopped, but the warrant ledger has not recorded the revocation. Revoke again to finish it.',
    );
  } finally {
    invalidateWarrantCache(caseId, resource, grantedToId);
  }
}
