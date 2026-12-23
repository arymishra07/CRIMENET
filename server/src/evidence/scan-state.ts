/**
 * Whether a stored file may be opened. Its bytes are kept either way; until a scan has cleared
 * them, no viewer, download, import, export or reader touches them. The same goes for a file that
 * was changed outside the application, until two people have looked, see direct-access/incidents.ts.
 */
import { env } from '../env.js';
import type { Prisma } from '../generated/prisma/client.js';
import { AppError } from '../types/app-error.js';
import { isRecording } from './media/media-types.js';
import type { Verdict } from './virus-scan.js';
import { randomUUID } from 'node:crypto';

export const SCAN_STATES = ['PENDING_SCAN', 'CLEAN', 'QUARANTINED', 'SCAN_UNAVAILABLE', 'ERROR', 'TOO_LARGE_FOR_SCANNER'] as const;
export type ScanState = (typeof SCAN_STATES)[number];

/** States a later scan may still settle. A file older than scan states has none. */
export const WAITING_FOR_SCAN = ['PENDING_SCAN', 'SCAN_UNAVAILABLE', 'ERROR'];

export interface ScannedFile {
  scanStatus: string | null;
  processingStatus: string;
  processingError: string | null;
  changedOutsideAt: Date | null;
}
/** What to select for the functions below. */
export const SCAN_FIELDS = { scanStatus: true, processingStatus: true, processingError: true, changedOutsideAt: true } as const;

export function scanStateOf(file: ScannedFile): ScanState {
  // Before states were recorded, asking for a flagged file to be read again took its mark away,
  // but the scanner's words stayed.
  if (file.processingStatus === 'QUARANTINED' || file.processingError?.endsWith(' FOUND')) return 'QUARANTINED';
  return SCAN_STATES.find((state) => state === file.scanStatus) ?? 'PENDING_SCAN';
}

export function mayOpen(file: ScannedFile): boolean {
  if (file.changedOutsideAt) return false;
  const state = scanStateOf(file);
  if (state === 'CLEAN') return true;
  // A local demo runs without a scanner. A scanner that did look and did not say "clean" still counts.
  return env.ALLOW_UNSCANNED_FILES && (state === 'PENDING_SCAN' || state === 'SCAN_UNAVAILABLE');
}

/**
 * A recording the scanner cannot take is still read, but only by the media reader, which is locked down and has no
 * network. What that reader draws may be shown. The file itself stays shut: no download, no other reader.
 */
export function mayReadClosed(file: ScannedFile & { detectedMimeType: string }): boolean {
  return mayOpen(file) || (!file.changedOutsideAt && scanStateOf(file) === 'TOO_LARGE_FOR_SCANNER' && isRecording(file.detectedMimeType));
}

const REFUSALS: Partial<Record<ScanState, string>> = {
  QUARANTINED: 'The virus scanner flagged this file. It is kept, but it cannot be opened.',
  TOO_LARGE_FOR_SCANNER: 'This file is too large for the virus scanner, so nobody has checked it. It is kept, but it cannot be opened or downloaded.',
};

function refuseToOpen(file: ScannedFile): never {
  const state = scanStateOf(file);
  if (file.changedOutsideAt && state !== 'QUARANTINED') {
    throw AppError.conflict(409, 'This file was changed outside the application. It is kept, but it cannot be opened, checked or exported until an administrator and the officer in charge have looked at it and the right file is in its place.');
  }
  const reason = REFUSALS[state];
  throw AppError.conflict(409, reason ?? 'This file has not passed a virus scan yet. It is kept, but it cannot be opened until it has.');
}

export function assertMayOpen(file: ScannedFile): void {
  if (!mayOpen(file)) refuseToOpen(file);
}

export function assertMayReadClosed(file: ScannedFile & { detectedMimeType: string }): void {
  if (!mayReadClosed(file)) refuseToOpen(file);
}

export interface ReadingJob {
  id: string;
  caseId: string;
  detectedMimeType: string;
  originalFileName: string;
  origin: string;
}

export async function queueReading(tx: Pick<Prisma.TransactionClient, 'outboxEvent'>, file: ReadingJob): Promise<void> {
  await tx.outboxEvent.create({
    data: {
      topic: 'evidence.received',
      payload: {
        evidenceFileId: file.id,
        caseId: file.caseId,
        mimeType: file.detectedMimeType,
        fileName: file.originalFileName,
        origin: file.origin,
        runId: randomUUID(),
      },
      status: 'PENDING',
    },
  });
}

/**
 * Writes the outcome of a later scan. Two scans may finish together: a flag always wins, "clean" is
 * written once, and only one write queues the first reading.
 */
export async function settleScan(tx: Prisma.TransactionClient, evidenceFileId: string, verdict: Verdict): Promise<void> {
  const outcome = { scanStatus: verdict.state, scanEngine: verdict.engine };
  if (verdict.state === 'QUARANTINED') {
    await tx.evidenceFile.updateMany({
      where: { id: evidenceFileId },
      data: { ...outcome, processingStatus: 'QUARANTINED', processingError: verdict.details ?? null },
    });
    return;
  }
  const { count } = await tx.evidenceFile.updateMany({
    where: {
      id: evidenceFileId,
      OR: [{ scanStatus: null }, { scanStatus: { in: [...WAITING_FOR_SCAN, 'TOO_LARGE_FOR_SCANNER'] } }],
      processingStatus: { not: 'QUARANTINED' },
    },
    data: outcome,
  });
  if (count === 0 || (verdict.state !== 'CLEAN' && verdict.state !== 'TOO_LARGE_FOR_SCANNER')) return;

  const file = await tx.evidenceFile.findUniqueOrThrow({ where: { id: evidenceFileId } });
  if (!mayReadClosed(file)) return;
  const alreadyQueued = await tx.outboxEvent.findFirst({
    where: { topic: 'evidence.received', payload: { path: ['evidenceFileId'], equals: evidenceFileId } },
    select: { id: true },
  });
  if (file.processingStatus === 'UPLOADED' && !alreadyQueued) await queueReading(tx, file);
}
