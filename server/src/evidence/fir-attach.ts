/** How an FIR that was given before its case becomes the FIR of the case its officer registers, and of no other. */
import { audit } from '../audit/audit.service.js';
import { Prisma, type FirIntake } from '../generated/prisma/client.js';
import prisma from '../lib/db.js';
import { versionFor } from '../provenance/evidence-version.js';
import { AppError } from '../types/app-error.js';
import { settleFirstFir } from './fir-of-case.js';
import { mayOpen, queueReading, type ScannedFile } from './scan-state.js';
import type { TextCheck } from './text-check.js';

export const asScanned = (intake: Pick<FirIntake, 'scanStatus' | 'scanDetails'>): ScannedFile => ({
  scanStatus: intake.scanStatus,
  processingStatus: intake.scanStatus === 'QUARANTINED' ? 'QUARANTINED' : 'UPLOADED',
  processingError: intake.scanStatus === 'QUARANTINED' ? intake.scanDetails : null,
  changedOutsideAt: null,
});
export const ownOpen = (userId: string) => ({ uploadedById: userId, state: 'OPEN' as const, expiresAt: { gt: new Date() } });

/** Another officer's intake is answered like one that does not exist. */
export async function openIntake(userId: string, id: string): Promise<FirIntake> {
  const intake = await prisma.firIntake.findFirst({ where: { id, ...ownOpen(userId) } });
  if (!intake) throw AppError.notFound(404, 'This FIR is not waiting for a case. It was used, removed, or its time ran out.');
  return intake;
}

/** What came out of the file has to be read back, unless the officer filled the form in by hand. */
export async function assertReadBack(userId: string, fir: { intakeId: string; filledInByHand: boolean }, readBackOf: string | undefined): Promise<void> {
  const intake = await openIntake(userId, fir.intakeId);
  if (readBackOf && readBackOf !== intake.id) throw AppError.badRequest(400, 'The values were read back from another file than the FIR of this case.');
  const offered = (intake.reading as TextCheck | null)?.fir?.fields.length ?? 0;
  if (offered > 0 && !readBackOf && !fir.filledInByHand) {
    throw AppError.badRequest(400, 'Read back and confirm the values that were read from the FIR, or say that you filled in the form by hand.');
  }
}

/** In the transaction that registers the case: both happen or neither. Used or run out meanwhile: refused. */
export async function attachToCase(tx: Prisma.TransactionClient, userId: string, id: string, caseId: string): Promise<{ uploadedAt: Date }> {
  const { count } = await tx.firIntake.updateMany({
    where: { id, ...ownOpen(userId) }, data: { state: 'ATTACHED', endedAt: new Date(), caseId, reading: Prisma.DbNull },
  });
  if (count !== 1) throw AppError.conflict(409, 'This FIR is not waiting for a case any more, so the case was not registered. Give the FIR again.');
  const intake = await tx.firIntake.findUniqueOrThrow({ where: { id } });
  const { processingStatus, processingError } = asScanned(intake);
  const file = await tx.evidenceFile.create({
    data: {
      id, caseId, originalFileName: intake.originalFileName, declaredMimeType: intake.declaredMimeType, detectedMimeType: intake.detectedMimeType,
      sizeBytes: intake.sizeBytes, sha256Hash: intake.sha256Hash, sha512Hash: intake.sha512Hash, storageKey: intake.storageKey,
      processingStatus: processingStatus as 'UPLOADED' | 'QUARANTINED', processingError, scanStatus: intake.scanStatus, scanEngine: intake.scanEngine,
      ledgerTxId: intake.ledgerTxId, ledgerState: intake.ledgerState, origin: 'UPLOAD', sourceType: 'FIR', suggestedSourceType: 'FIR',
      uploadedById: intake.uploadedById, uploadedAt: intake.uploadedAt,
      version: { create: await versionFor(tx, { id, caseId }) },
    },
  });
  await settleFirstFir(tx, caseId);
  if (mayOpen(file)) await queueReading(tx, file);
  return { uploadedAt: intake.uploadedAt };
}

/** The first line of its custody in the case, dated by when the server received it. */
export const recordAttached = (userId: string, id: string, caseId: string, uploadedAt: Date) =>
  audit.record({
    action: 'EVIDENCE_UPLOAD', actorType: 'USER', outcome: 'SUCCESS', userId, caseId, resourceType: 'evidence', resourceId: id,
    purpose: `FIR received ${uploadedAt.toISOString()}, before the case was registered`, metadata: { firIntakeId: id },
  });
