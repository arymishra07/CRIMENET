/**
 * An FIR given before its case exists. It is received exactly like evidence and recorded at that moment. Only the
 * officer who gave it can see it, and all it can become is the FIR of the case that officer registers. The evidence
 * file then keeps the id, the stored object, the fingerprints and the time of upload, so its custody has no break.
 */
import type { Readable } from 'node:stream';
import { audit } from '../audit/audit.service.js';
import { env } from '../env.js';
import { Prisma, type FirIntake } from '../generated/prisma/client.js';
import prisma from '../lib/db.js';
import { AppError } from '../types/app-error.js';
import { logger } from '../utils/logger.js';
import { quarantined } from './copies/places.js';
import { dropUnrecorded, removeCopies } from './copies/remove-copies.js';
import type { FirIntakeView } from './fir.schemas.js';
import { asScanned, openIntake, ownOpen } from './fir-attach.js';
import { receiveFile } from './receive-file.js';
import { mayOpen, scanStateOf } from './scan-state.js';

/** An FIR is a document or a photograph of one. Every page of it can be shown here, which is not so for a Word document. */
const FIR_MIMES = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/heic'];
const MOST_OPEN = 5;
const HOUR = 3_600_000;

const record = (intake: { id: string }, event: { userId?: string; action: 'EVIDENCE_UPLOAD' | 'WRITE' | 'SYSTEM_TASK'; purpose: string }) =>
  audit.record({ ...event, actorType: event.userId ? 'USER' : 'SYSTEM', outcome: 'SUCCESS', resourceType: 'fir_intake', resourceId: intake.id });

export async function giveFir(userId: string, given: { stream: Readable; fileName: string; declaredMime: string }): Promise<FirIntakeView> {
  // Before anything is stored: a refusal later would leave the bytes behind.
  if ((await prisma.firIntake.count({ where: ownOpen(userId) })) >= MOST_OPEN) {
    throw AppError.conflict(409, `${MOST_OPEN} of your FIR files are still waiting for a case. Register or remove one of them first.`);
  }
  const { verdict, suggested: _, quarantineKey, ...file } = await receiveFile({
    ...given, keyOf: (id, ending) => `intake/${id}/original${ending}`,
    onlyMimes: FIR_MIMES, onlyWords: 'The FIR is given here as a PDF or a photograph. Save it as PDF, or register the case first and add the file to it.',
  });
  const uploadedAt = new Date();
  const intake = await prisma.$transaction(async (tx) => {
    const row = await tx.firIntake.create({
      data: {
        ...file, originalFileName: given.fileName, uploadedById: userId, uploadedAt, expiresAt: new Date(uploadedAt.getTime() + env.FIR_INTAKE_HOURS * HOUR),
        scanStatus: verdict.state, scanEngine: verdict.engine, scanDetails: verdict.details ?? null,
      },
    });
    await tx.storedCopy.create({ data: quarantined(file, quarantineKey) });
    await tx.outboxEvent.create({ data: { topic: 'fir-intake.received', payload: { intakeId: row.id }, status: 'PENDING' } });
    return row;
  }).catch(async (error: unknown) => {
    await dropUnrecorded(quarantineKey);
    throw error;
  });
  await record(intake, { userId, action: 'EVIDENCE_UPLOAD', purpose: 'FIR given before its case' });
  return shown(intake);
}

function shown(intake: FirIntake): FirIntakeView {
  const file = asScanned(intake);
  const locked = !mayOpen(file);
  return {
    id: intake.id, fileName: intake.originalFileName, mimeType: intake.detectedMimeType, sizeBytes: Number(intake.sizeBytes), sha256: intake.sha256Hash,
    uploadedAt: intake.uploadedAt.toISOString(), expiresAt: intake.expiresAt.toISOString(), scanState: scanStateOf(file), locked,
    readState: locked ? 'LOCKED' : intake.readError ? 'ERROR' : intake.readAt ? 'READ' : 'WAITING',
    readError: intake.readError,
    textCheck: intake.reading ?? null,
  };
}

export const intakeOf = async (userId: string, id: string): Promise<FirIntakeView> => shown(await openIntake(userId, id));
export const waitingIntakes = async (userId: string): Promise<FirIntakeView[]> =>
  (await prisma.firIntake.findMany({ where: ownOpen(userId), orderBy: { uploadedAt: 'desc' } })).map(shown);

export async function discardIntake(userId: string, id: string): Promise<void> {
  const { count } = await prisma.firIntake.updateMany({ where: { id, ...ownOpen(userId) }, data: { state: 'DISCARDED', endedAt: new Date(), reading: Prisma.DbNull } });
  if (count !== 1) throw AppError.notFound(404, 'This FIR is not waiting for a case.');
  await record({ id }, { userId, action: 'WRITE', purpose: 'FIR taken back before a case was registered' });
  // A store that does not answer now is asked again by the hourly job.
  await removeFile(id).catch((err) => logger.warn({ err, intakeId: id }, 'The file of a discarded FIR is still in the store'));
}

/** Only for an intake that ended without a case. The fingerprint and the times stay as a receipt. */
async function removeFile(id: string): Promise<boolean> {
  const intake = await prisma.firIntake.findFirst({ where: { id, state: { in: ['DISCARDED', 'EXPIRED'] }, bytesRemovedAt: null }, select: { storageKey: true } });
  if (!intake || (await prisma.evidenceFile.findUnique({ where: { id }, select: { id: true } }))) return false;
  if (!(await removeCopies({ id, storageKey: intake.storageKey }))) return false;
  await prisma.firIntake.update({ where: { id }, data: { bytesRemovedAt: new Date(), originalFileName: '(removed)' } });
  await record({ id }, { action: 'SYSTEM_TASK', purpose: 'The file of an FIR without a case was removed' });
  return true;
}

export async function endUnusedIntakes(limit = 100): Promise<{ expired: number; removed: number }> {
  const late = await prisma.firIntake.findMany({ where: { state: 'OPEN', expiresAt: { lte: new Date() } }, select: { id: true }, take: limit });
  let expired = 0;
  for (const { id } of late) {
    // It may have become the FIR of a case since it was found.
    const { count } = await prisma.firIntake.updateMany({ where: { id, state: 'OPEN' }, data: { state: 'EXPIRED', endedAt: new Date(), reading: Prisma.DbNull } });
    if (count === 0) continue;
    expired++;
    await record({ id }, { action: 'SYSTEM_TASK', purpose: 'No case was registered with this FIR in time' });
  }
  const ended = await prisma.firIntake.findMany({ where: { state: { in: ['DISCARDED', 'EXPIRED'] }, bytesRemovedAt: null }, select: { id: true }, take: limit });
  let removed = 0;
  for (const { id } of ended) {
    const gone = await removeFile(id).catch((err) => (logger.warn({ err, intakeId: id }, 'The file of an unused FIR is still in the store'), false));
    if (gone) removed++;
  }
  return { expired, removed };
}
