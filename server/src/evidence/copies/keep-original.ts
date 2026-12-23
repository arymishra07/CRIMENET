/**
 * Makes the original of a file after a clean scan: copied from quarantine, hashed on the way, and what then lies in its
 * place is read once more. Only if that is what was received does it count as the original, and only then does the copy in
 * quarantine go. Each step can be broken off and done again; a second job waits for the first.
 */
import { setTimeout as sleep } from 'node:timers/promises';
import { openOrExtend } from '../../direct-access/incidents.js';
import { hashStoredFile, type StoredBytes } from '../../direct-access/store-reader.js';
import { checkStoredFile } from '../../direct-access/stored-check.js';
import type { StoredCopy } from '../../generated/prisma/client.js';
import prisma from '../../lib/db.js';
import { downloadStream, removeStored, uploadStream } from '../../storage/object-store.js';
import { AppError } from '../../types/app-error.js';
import { logger } from '../../utils/logger.js';
import { asScanned } from '../fir-attach.js';
import { SCAN_FIELDS, scanStateOf, type ScannedFile } from '../scan-state.js';
import { checkedStream, isOtherBytes } from './checked-stream.js';
import { goneIsNull, originalRow, type Fingerprinted } from './places.js';

export interface KeptFile extends Fingerprinted, ScannedFile { caseId: string | null; detectedMimeType: string }

/** The evidence file, or the FIR that still waits for its case. */
export async function keptFile(id: string): Promise<KeptFile | null> {
  const fields = { id: true, storageKey: true, sizeBytes: true, sha256Hash: true, sha512Hash: true, detectedMimeType: true } as const;
  const file = await prisma.evidenceFile.findUnique({ where: { id }, select: { ...fields, caseId: true, ...SCAN_FIELDS } });
  if (file) return file;
  const intake = await prisma.firIntake.findFirst({ where: { id, state: 'OPEN' }, select: { ...fields, scanStatus: true, scanDetails: true } });
  return intake && { ...intake, caseId: null, ...asScanned(intake) };
}

const isClean = (file: KeptFile | null) => file !== null && !file.changedOutsideAt && scanStateOf(file) === 'CLEAN';
export const isWhatWasReceived = (read: StoredBytes, copy: Pick<StoredCopy, 'sha256' | 'sha512' | 'sizeBytes'>) =>
  read.state === 'READ' && read.sha256 === copy.sha256 && read.sha512 === copy.sha512 && read.size === copy.sizeBytes;

const CLAIM_MS = 60_000;

/** The place belongs to one job at a time. A job that died loses it after a minute. */
async function claim(file: KeptFile): Promise<{ row: StoredCopy; release: () => Promise<void> } | null> {
  await prisma.storedCopy.createMany({ data: [originalRow(file)], skipDuplicates: true });
  const row = await prisma.storedCopy.findUniqueOrThrow({ where: { evidenceFileId_place: { evidenceFileId: file.id, place: 'ORIGINAL' } } });
  let until = new Date(Date.now() + CLAIM_MS);
  const free = { OR: [{ claimedUntil: null }, { claimedUntil: { lt: new Date() } }] };
  if ((await prisma.storedCopy.updateMany({ where: { id: row.id, state: { in: ['MAKING', 'DIFFERS'] }, ...free }, data: { claimedUntil: until } })).count === 0) return null;
  const move = async (next: Date | null) => {
    const { count } = await prisma.storedCopy.updateMany({ where: { id: row.id, claimedUntil: until }, data: { claimedUntil: next } });
    if (count > 0 && next) until = next;
    else clearInterval(renewing);
  };
  const renewing = setInterval(() => void move(new Date(Date.now() + CLAIM_MS)).catch((err: unknown) => logger.warn({ err }, 'A claim on a stored file could not be renewed')), CLAIM_MS / 3);
  renewing.unref();
  return { row, release: () => move(null) };
}

async function leaveQuarantine(received: StoredCopy): Promise<void> {
  if (received.state === 'REMOVED') return;
  await removeStored(received.storageKey);
  await prisma.storedCopy.update({ where: { id: received.id }, data: { state: 'REMOVED', removedAt: new Date() } });
}

/** Nothing was used and nothing was removed. The file is locked and the incident opened, like any change made outside the application. */
async function differs(file: KeptFile, place: StoredCopy, problem: string, present: StoredBytes, startedAt: Date): Promise<'DIFFERS'> {
  const now = new Date();
  await prisma.storedCopy.update({ where: { id: place.id }, data: { matches: false, comparedAt: now, problem, ...(place.place === 'ORIGINAL' ? { state: 'DIFFERS' } : {}) } });
  if (file.caseId) {
    await prisma.evidenceStageLog.create({ data: { evidenceFileId: file.id, stage: 'KEEP_ORIGINAL', status: 'ERROR', startedAt, finishedAt: now, error: problem } });
    await checkStoredFile(file.id);
  } else {
    const read = present.state === 'READ' ? present : null;
    await openOrExtend({ subject: `object:${place.storageKey}`, kind: 'OBJECT', evidenceFileId: null, caseId: null }, { from: place.madeAt, to: now }, {
      check: read ? 'MISMATCH' : 'MISSING', changed: 'FILE', recordedSha256: place.sha256, presentSha256: read?.sha256 ?? null, recordedSizeBytes: place.sizeBytes.toString(),
      presentSizeBytes: read?.size.toString() ?? null, storeChangedAt: read?.changedAt?.toISOString() ?? null, checkedAt: now.toISOString(),
    }, true);
  }
  return 'DIFFERS';
}

async function make(file: KeptFile, received: StoredCopy, original: StoredCopy): Promise<'KEPT' | 'DIFFERS'> {
  const startedAt = new Date();
  // What an earlier try left is only compared. Nothing that lies there is ever written over.
  let present = await hashStoredFile(file.storageKey);
  if (present.state === 'MISSING') {
    try {
      const source = await downloadStream(received.storageKey).catch(goneIsNull);
      if (!source) return await differs(file, received, 'The file is no longer in quarantine, so no original was made from it.', { state: 'MISSING' }, startedAt);
      await uploadStream(file.storageKey, checkedStream(source, received), file.detectedMimeType);
    } catch (error) {
      if (!isOtherBytes(error)) throw error;
      return differs(file, received, 'The file in quarantine is no longer the one that was received, so no original was made from it.', await hashStoredFile(received.storageKey), startedAt);
    }
    present = await hashStoredFile(file.storageKey);
  }
  if (present.state !== 'READ') throw AppError.serviceUnavailable(503, 'The file store did not answer, so the original was not made yet.');
  if (!isWhatWasReceived(present, received)) return differs(file, original, 'Something else than the received file lies in the place of the original.', present, startedAt);

  const now = new Date();
  await prisma.$transaction(async (tx) => {
    await tx.storedCopy.update({ where: { id: original.id }, data: { state: 'KEPT', madeAt: now, comparedAt: now, matches: true, problem: null } });
    if (file.caseId) await tx.evidenceStageLog.create({ data: { evidenceFileId: file.id, stage: 'KEEP_ORIGINAL', status: 'COMPLETED', startedAt, finishedAt: now } });
  });
  await leaveQuarantine(received);
  return 'KEPT';
}

/** WAITS: no scan has cleared the file. BUSY: another job is making the original. */
export type Kept = 'KEPT' | 'WAITS' | 'DIFFERS' | 'BUSY';

async function tryOnce(id: string): Promise<Kept> {
  const copies = await prisma.storedCopy.findMany({ where: { evidenceFileId: id } });
  const received = copies.find(({ place }) => place === 'QUARANTINE');
  // Stored before copies were made: the original is where it has always been.
  if (!received) return 'KEPT';
  if (copies.some(({ place, state }) => place === 'ORIGINAL' && state === 'KEPT')) {
    await leaveQuarantine(received);
    return 'KEPT';
  }
  const file = await keptFile(id);
  if (!file || !isClean(file)) return 'WAITS';
  const mine = await claim(file);
  if (!mine) return 'BUSY';
  try {
    // Asked again now that everybody sees the claim: an FIR that was just taken back is not copied any more.
    if (!isClean(await keptFile(id))) return 'WAITS';
    return await make(file, received, mine.row);
  } finally {
    await mine.release();
  }
}

export async function keepOriginal(id: string, waitMs = 0): Promise<Kept> {
  for (const until = Date.now() + waitMs; ; await sleep(250)) {
    const kept = await tryOnce(id);
    if (kept !== 'BUSY' || Date.now() >= until) return kept;
  }
}
