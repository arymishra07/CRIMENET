/**
 * Evidence anchoring.
 *
 * A ledger that cannot be reached never blocks intake: an alert is raised, a retry is
 * queued for Inngest, and the caller carries on.
 */
import prisma from '../lib/db.js';
import { anchorOnLedger } from './ledger-client.service.js';
import { raiseSystemAlert } from '../insider/system-alert.js';
import { logger } from '../utils/logger.js';

export type LedgerState = 'PENDING' | 'RECORDED' | 'FAILED' | 'CONFLICT';

/** Files from before the state was kept have only the reference, or nothing. */
export function ledgerStateOf(file: { ledgerState?: string | null; ledgerTxId: string | null }): LedgerState {
  if (file.ledgerState === 'CONFLICT') return 'CONFLICT';
  if (file.ledgerTxId) return 'RECORDED';
  return file.ledgerState === 'FAILED' ? 'FAILED' : 'PENDING';
}

/** Writes the hash to the ledger and keeps the reference. false: the ledger did not take it. */
async function writeAnchor(evidenceId: string, fileHash: string): Promise<boolean> {
  const note = (ledgerState: LedgerState, ledgerTxId?: string) =>
    prisma.evidenceFile.update({
      where: { id: evidenceId },
      data: { ledgerState, ledgerAttempts: { increment: 1 }, ledgerLastTriedAt: new Date(), ...(ledgerTxId && { ledgerTxId }) },
    });
  let result: Awaited<ReturnType<typeof anchorOnLedger>>;
  try {
    result = await anchorOnLedger({
      type: 'EVIDENCE_HASH',
      resourceType: 'EvidenceFile',
      resourceId: evidenceId,
      payloadHash: fileHash,
    });
    if (result?.status === 'tamper') {
      throw new Error(`TAMPER_DETECTED: evidenceId=${evidenceId} has a conflicting hash on the ledger`);
    }
  } catch (err) {
    // The ledger holds another fingerprint for this file. Trying again cannot change that.
    await note('CONFLICT');
    throw err;
  }
  if (!result) {
    await note('FAILED');
    return false;
  }

  const anchor = await prisma.ledgerAnchor.create({
    data: {
      ledgerSeq: BigInt(result.seq),
      ledgerEntryId: result.id,
      resourceType: 'EvidenceFile',
      resourceId: evidenceId,
      anchorType: 'EVIDENCE_HASH',
    },
  });
  await note('RECORDED', anchor.id);
  return true;
}

export async function anchorEvidenceFile(evidenceId: string, fileHash: string): Promise<void> {
  if (await writeAnchor(evidenceId, fileHash)) return;

  // Neither of these may stop the file coming in, but a failure to write them is not silent.
  await raiseSystemAlert('LEDGER_ANCHOR_FAILURE', 'HIGH', evidenceId, {
    evidenceId,
    failedAt: new Date().toISOString(),
  }).catch((err) => logger.error(err, '[ledger] The failed anchor could not be raised as an alert'));
  await prisma.outboxEvent
    .create({ data: { topic: 'ledger.anchor.retry', payload: { resourceId: evidenceId, payloadHash: fileHash } } })
    .catch((err) => logger.error(err, '[ledger] The failed anchor could not be queued again'));
}

/** Throws while the ledger still will not take it, so that Inngest tries again. */
export async function retryEvidenceAnchor(evidenceId: string, fileHash: string): Promise<'anchored' | 'nothing-to-do'> {
  const file = await prisma.evidenceFile.findUnique({ where: { id: evidenceId }, select: { ledgerTxId: true, ledgerState: true } });
  if (!file || file.ledgerTxId || file.ledgerState === 'CONFLICT') return 'nothing-to-do';
  if (!(await writeAnchor(evidenceId, fileHash))) throw new Error(`The ledger did not take the anchor of ${evidenceId}`);
  return 'anchored';
}

/** Files whose fingerprint is still not on the ledger ten minutes after they came in, longest untried first. */
export async function filesToAnchor(limit = 50): Promise<Array<{ id: string; sha256Hash: string }>> {
  return prisma.evidenceFile.findMany({
    where: {
      ledgerTxId: null,
      isTripwire: false,
      uploadedAt: { lt: new Date(Date.now() - 10 * 60_000) },
      OR: [{ ledgerState: null }, { ledgerState: { in: ['PENDING', 'FAILED'] } }],
    },
    orderBy: { ledgerLastTriedAt: { sort: 'asc', nulls: 'first' } },
    select: { id: true, sha256Hash: true },
    take: limit,
  });
}
