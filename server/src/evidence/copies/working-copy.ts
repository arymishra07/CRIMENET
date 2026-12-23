/**
 * The only way to the bytes of a file for everything that reads it: text, pictures, signatures, tables, imports, pages on
 * the screen. A working copy is made from the original when it is first needed, and what is handed over is compared with
 * the fingerprint of what was received every time. One that differs is thrown away, reported and made again, after the
 * original itself was checked. Only downloads of the original, exports and checks open the original.
 */
import { createHash } from 'node:crypto';
import { openOrExtend } from '../../direct-access/incidents.js';
import { hashStoredFile } from '../../direct-access/store-reader.js';
import { checkStoredFile } from '../../direct-access/stored-check.js';
import { env } from '../../env.js';
import type { StoredCopy } from '../../generated/prisma/client.js';
import prisma from '../../lib/db.js';
import { downloadAsBuffer, downloadStream, removeStored, uploadStream } from '../../storage/object-store.js';
import { storedSize } from '../../storage/parts-store.js';
import { AppError } from '../../types/app-error.js';
import { assertMayOpen, assertMayReadClosed, mayOpen } from '../scan-state.js';
import { checkedStream, isOtherBytes, OtherBytes } from './checked-stream.js';
import type { WorkingCheck } from './how-kept.schemas.js';
import { isWhatWasReceived, keepOriginal, keptFile, type KeptFile } from './keep-original.js';
import { isGone, noteCompared, quarantined, whereItLies, workingKey } from './places.js';

/** Where to read, and what has to be found there. */
export interface Copy { storageKey: string; sha256: string }

/** How long somebody at the screen waits for a file that is just being moved out of quarantine. */
const WAIT_MS = 20_000;

/** Final for a job that reads: asking again gives the same answer. */
const changed = () => AppError.unprocessable(422, 'The stored file no longer matches the fingerprint taken when it was received, so it was not read.');
/** Changed, locked, or not there at all. Otherwise it was the store that failed. */
export const isAboutTheFile = (error: unknown): error is AppError => error instanceof AppError && error.statusCode < 500;

async function fileOf(id: string): Promise<KeptFile> {
  const file = await keptFile(id);
  if (!file) throw AppError.notFound(404, 'Evidence not found');
  return file;
}

/** Too large to be stored twice. The reader of recordings compares its own temporary copy instead. */
export const isStoredTwice = (file: { sizeBytes: bigint }) => file.sizeBytes <= BigInt(env.EVIDENCE_MAX_MB) * 1_048_576n;

/** Checks the received bytes where they lie. A changed file is locked and reported by that. */
async function originalIsGood(file: KeptFile): Promise<boolean> {
  if (file.caseId) {
    const check = (await checkStoredFile(file.id))?.found.check;
    if (check === 'ERROR') throw AppError.serviceUnavailable(503, 'The stored file could not be read. Try again later.');
    return check === 'MATCH';
  }
  const { storageKey, answer } = await whereItLies(file, hashStoredFile, ({ state }) => state === 'MISSING');
  const good = isWhatWasReceived(answer, quarantined(file, storageKey));
  await noteCompared(file, storageKey, good);
  return good;
}

/** Where the original is, for those who may open it. A file that opens without a scan has none yet: it is still in quarantine. */
export async function originalOf(file: { id: string; storageKey: string }): Promise<{ storageKey: string; from: 'ORIGINAL' | 'QUARANTINE' }> {
  const kept = await keepOriginal(file.id, WAIT_MS);
  if (kept === 'KEPT') return { storageKey: file.storageKey, from: 'ORIGINAL' };
  if (kept === 'BUSY') throw AppError.serviceUnavailable(503, 'This file is just being put in its place. Try again in a moment.');
  if (kept === 'DIFFERS') throw changed();
  const waiting = await prisma.storedCopy.findUniqueOrThrow({ where: { evidenceFileId_place: { evidenceFileId: file.id, place: 'QUARANTINE' } } });
  return { storageKey: waiting.storageKey, from: 'QUARANTINE' };
}

async function make(file: KeptFile, again = false): Promise<StoredCopy> {
  const source = await originalOf(file);
  const { place: _, state: __, ...copy } = quarantined(file, workingKey(file.id, file.storageKey));
  try {
    await uploadStream(copy.storageKey, checkedStream(await downloadStream(source.storageKey), copy), file.detectedMimeType);
  } catch (error) {
    if (!isOtherBytes(error) && !isGone(error)) throw error;
    // It may have moved out of quarantine in this moment.
    if ((await originalIsGood(file)) && !again) return make(file, true);
    throw changed();
  }
  const now = { madeFrom: source.from, state: 'KEPT' as const, madeAt: new Date(), comparedAt: null, matches: null, usedAt: null, removedAt: null, problem: null };
  const place = { evidenceFileId: file.id, place: 'WORKING' as const };
  // Its name and fingerprints never change, and with separate accounts the application may not even set them again.
  return prisma.storedCopy.upsert({ where: { evidenceFileId_place: place }, create: { ...copy, ...now, ...place }, update: now });
}

/** Returns false when the copy was right after all and only the reading of it went wrong. */
export async function throwAway(file: KeptFile, copy: StoredCopy): Promise<boolean> {
  if (!(await originalIsGood(file))) throw changed();
  const present = await hashStoredFile(copy.storageKey);
  if (isWhatWasReceived(present, copy)) return false;
  if (present.state === 'ERROR') throw AppError.serviceUnavailable(503, 'The file store did not answer. Try again later.');
  const now = new Date();
  const read = present.state === 'READ' ? present : null;
  if (read) {
    await openOrExtend({ subject: `object:${copy.storageKey}`, kind: 'OBJECT', evidenceFileId: null, caseId: file.caseId }, { from: copy.comparedAt ?? copy.madeAt, to: now }, {
      check: 'MISMATCH', changed: 'FILE', recordedSha256: copy.sha256, presentSha256: read.sha256, recordedSizeBytes: copy.sizeBytes.toString(),
      presentSizeBytes: read.size.toString(), storeChangedAt: read.changedAt?.toISOString() ?? null, checkedAt: now.toISOString(),
    }, true);
  }
  await removeStored(copy.storageKey);
  await prisma.storedCopy.update({ where: { id: copy.id }, data: { state: 'REMOVED', removedAt: now, ...(read && { matches: false, comparedAt: now }) } });
  return true;
}

/** For an officer who asks, once the original was found good. */
export async function compareWorkingCopy(id: string): Promise<WorkingCheck> {
  const copy = await prisma.storedCopy.findUnique({ where: { evidenceFileId_place: { evidenceFileId: id, place: 'WORKING' } } });
  if (copy?.state !== 'KEPT') return 'NOT_MADE';
  const present = await hashStoredFile(copy.storageKey);
  if (present.state === 'ERROR') return 'NOT_CHECKED';
  if (isWhatWasReceived(present, copy)) {
    await prisma.storedCopy.update({ where: { id: copy.id }, data: { comparedAt: new Date(), matches: true } });
    return 'MATCH';
  }
  const file = await fileOf(id);
  if (await throwAway(file, copy)) await make(file);
  return 'REPLACED';
}

export async function withWorkingCopy<T>(id: string, use: (copy: Copy) => Promise<T>): Promise<T> {
  const file = await fileOf(id);
  assertMayOpen(file);
  if (!isStoredTwice(file)) throw AppError.badRequest(413, 'This file is too large for a working copy.');
  for (let again = false; ; again = true) {
    const known = await prisma.storedCopy.findUnique({ where: { evidenceFileId_place: { evidenceFileId: id, place: 'WORKING' } } });
    const copy = known?.state === 'KEPT' ? known : await make(file);
    try {
      const result = await use({ storageKey: copy.storageKey, sha256: copy.sha256 });
      const now = new Date();
      await prisma.storedCopy.update({ where: { id: copy.id }, data: { usedAt: now, comparedAt: now, matches: true } });
      return result;
    } catch (error) {
      if (!isOtherBytes(error) && !isGone(error)) throw error;
      if (again) throw AppError.serviceUnavailable(503, 'The working copy of this file could not be read. Try again later.');
      await throwAway(file, copy);
    }
  }
}

/** The bytes of the working copy, compared before they are handed over. */
export const readWorkingCopy = (id: string): Promise<Buffer> =>
  withWorkingCopy(id, async ({ storageKey, sha256 }) => {
    const bytes = await downloadAsBuffer(storageKey);
    if (createHash('sha256').update(bytes).digest('hex') !== sha256) throw new OtherBytes();
    return bytes;
  });

/**
 * For the closed reader of recordings, which makes a temporary copy, compares it and works on that. A recording above the
 * usual limit is not stored twice, and one that no scan has cleared stays where it is: both are read in their place.
 */
export async function withRecording<T>(id: string, use: (copy: Copy) => Promise<T>): Promise<T> {
  const file = await fileOf(id);
  assertMayReadClosed(file);
  if (mayOpen(file) && isStoredTwice(file)) return withWorkingCopy(id, use);
  const { storageKey } = mayOpen(file) ? await originalOf(file) : await whereItLies(file, storedSize, (size) => size === null);
  try {
    return await use({ storageKey, sha256: file.sha256Hash.toLowerCase() });
  } catch (error) {
    if (!isOtherBytes(error) && !isGone(error)) throw error;
    if (await originalIsGood(file)) throw AppError.serviceUnavailable(503, 'The recording could not be read. Try again later.');
    throw changed();
  }
}
