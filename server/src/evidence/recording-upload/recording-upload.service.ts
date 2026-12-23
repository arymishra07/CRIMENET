/**
 * A large recording on its way in: started, sent in parts in any order, finished or given up. The parts go straight to
 * the file store. Until the check after the last part has made the evidence record, none of this is evidence.
 */
import { randomUUID } from 'node:crypto';
import type { Readable } from 'node:stream';
import type { z } from 'zod';
import { audit } from '../../audit/audit.service.js';
import { env } from '../../env.js';
import type { Prisma } from '../../generated/prisma/client.js';
import prisma from '../../lib/db.js';
import { beginObject, dropParts } from '../../storage/parts-store.js';
import { AppError } from '../../types/app-error.js';
import { logger } from '../../utils/logger.js';
import { quarantineKey } from '../copies/places.js';
import { mayOpen, SCAN_FIELDS, scanStateOf } from '../scan-state.js';
import { cleanUp } from './clean-up.js';
import { passPart } from './pass-part.js';
import type { startUploadBody, UploadDetail, UploadView } from './recording-upload.schemas.js';

const MB = 1024 * 1024;
const HOUR = 3_600_000;
/** How long an ended upload stays on the officer's list. */
const SHOWN_AFTER_END = 24 * HOUR;
/** One start at a time, so that two together cannot both take the last free place. */
const START_LOCK = 0x5245434f;

const WITH_VIEW = {
  _count: { select: { parts: true } },
  evidenceFile: { select: { id: true, ...SCAN_FIELDS } },
} as const satisfies Prisma.RecordingUploadInclude;
type Upload = Prisma.RecordingUploadGetPayload<{ include: typeof WITH_VIEW }>;

const viewOf = (upload: Upload): UploadView => ({
  id: upload.id,
  fileName: upload.fileName,
  sizeBytes: Number(upload.sizeBytes),
  partBytes: upload.partBytes,
  partCount: upload.partCount,
  arrivedParts: upload._count.parts,
  state: upload.state,
  problem: upload.problem,
  startedAt: upload.startedAt.toISOString(),
  endsAt: upload.endsAt.toISOString(),
  sentAt: upload.sentAt?.toISOString() ?? null,
  evidence: upload.evidenceFile && {
    id: upload.evidenceFile.id,
    duplicate: upload.evidenceFile.id !== upload.id,
    scanState: scanStateOf(upload.evidenceFile),
    locked: !mayOpen(upload.evidenceFile),
  },
});

export const recordStep = (
  upload: { id: string; caseId: string }, step: string, userId: string | null, more: Record<string, unknown> = {}, outcome: 'SUCCESS' | 'ERROR' = 'SUCCESS',
) =>
  audit.record({
    action: userId ? 'EVIDENCE_UPLOAD' : 'SYSTEM_TASK', actorType: userId ? 'USER' : 'SYSTEM', outcome, ...(userId ? { userId } : {}),
    caseId: upload.caseId, resourceType: 'recording_upload', resourceId: upload.id, metadata: { step, ...more },
  });

export async function caseIdOfUpload(id: string): Promise<string | undefined> {
  return (await prisma.recordingUpload.findUnique({ where: { id }, select: { caseId: true } }))?.caseId;
}

/** The case was checked before. This is about the person: nobody else goes on with an officer's upload. */
async function own(id: string, userId: string): Promise<Upload> {
  const upload = await prisma.recordingUpload.findUnique({ where: { id }, include: WITH_VIEW });
  if (!upload) throw AppError.notFound(404, 'This upload was not found.');
  if (upload.startedById !== userId) throw AppError.forbidden(403, 'Another officer started this upload. Only that officer can go on with it.');
  return upload;
}

function assertReceiving(upload: Pick<Upload, 'state' | 'endsAt'>): void {
  if (upload.state === 'RECEIVING' && upload.endsAt > new Date()) return;
  const why = {
    RECEIVING: 'The time for this upload is over. Start it again.',
    EXPIRED: 'The time for this upload is over. Start it again.',
    CANCELLED: 'This upload was cancelled.',
    FAILED: 'This upload failed its check. Start it again.',
    CHECKING: 'All parts are here already, and the file is being checked.',
    RECORDED: 'This upload is finished.',
  }[upload.state];
  throw AppError.conflict(409, why);
}

export async function startUpload(caseId: string, userId: string, asked: z.infer<typeof startUploadBody>): Promise<UploadView> {
  // Whether it really is a recording is found from the first part.
  if (asked.mimeType && asked.mimeType !== 'application/octet-stream' && !/^(video|audio)\//.test(asked.mimeType)) {
    throw AppError.badRequest(400, 'Only a video or sound recording can be sent in parts.');
  }
  if (asked.sizeBytes > env.RECORDING_MAX_MB * MB) {
    throw AppError.badRequest(413, `The recording is larger than ${env.RECORDING_MAX_MB} MB, the most one recording may have`);
  }
  const id = randomUUID();
  const storageKey = quarantineKey(id, '');
  const partBytes = Math.round(env.RECORDING_PART_MB * MB);
  const storeUploadId = await beginObject(storageKey);
  try {
    const upload = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${START_LOCK}::bigint)`;
      const now = new Date();
      const unfinished = { OR: [{ state: 'CHECKING' as const }, { state: 'RECEIVING' as const, endsAt: { gt: now } }] };
      if ((await tx.recordingUpload.count({ where: { startedById: userId, ...unfinished } })) >= env.RECORDING_UPLOADS_PER_OFFICER) {
        throw AppError.conflict(409, `You have ${env.RECORDING_UPLOADS_PER_OFFICER} unfinished uploads. Finish or cancel one first.`);
      }
      if ((await tx.recordingUpload.count({ where: { caseId, ...unfinished } })) >= env.RECORDING_UPLOADS_PER_CASE) {
        throw AppError.conflict(409, `This case has ${env.RECORDING_UPLOADS_PER_CASE} unfinished uploads. One of them has to be finished or cancelled first.`);
      }
      return tx.recordingUpload.create({
        data: {
          id, caseId, startedById: userId, storageKey, storeUploadId, partBytes,
          fileName: asked.fileName, declaredMimeType: asked.mimeType, sizeBytes: asked.sizeBytes, sourceType: asked.sourceType ?? null,
          collection: asked.collection ?? undefined,
          partCount: Math.ceil(asked.sizeBytes / partBytes), statedSha256: asked.sha256 ?? null,
          startedAt: now, endsAt: new Date(now.getTime() + env.RECORDING_UPLOAD_HOURS * HOUR),
        },
        include: WITH_VIEW,
      });
    });
    await recordStep(upload, 'upload-start', userId, { sizeBytes: asked.sizeBytes, parts: upload.partCount });
    return viewOf(upload);
  } catch (error) {
    await dropParts({ storageKey, storeUploadId }).catch((err) => logger.warn({ err }, 'An upload that was refused could not be taken back from the file store'));
    throw error;
  }
}

export async function readUpload(id: string, userId: string): Promise<UploadDetail> {
  const upload = await own(id, userId);
  const arrived = await prisma.recordingUploadPart.findMany({ where: { uploadId: id }, select: { number: true, sha256: true }, orderBy: { number: 'asc' } });
  return { ...viewOf(upload), arrived };
}

/** The officer's own uploads of a case: the unfinished ones, and those that ended in the last day. */
export async function listUploads(caseId: string, userId: string): Promise<{ onePieceBytes: number; maxBytes: number; uploads: UploadView[] }> {
  const uploads = await prisma.recordingUpload.findMany({
    where: { caseId, startedById: userId, OR: [{ endedAt: null }, { endedAt: { gt: new Date(Date.now() - SHOWN_AFTER_END) } }] },
    include: WITH_VIEW, orderBy: { startedAt: 'desc' }, take: 50,
  });
  return { onePieceBytes: env.EVIDENCE_MAX_MB * MB, maxBytes: env.RECORDING_MAX_MB * MB, uploads: uploads.map(viewOf) };
}

export interface SentPart { number: number; sha256: string; length: number; body: Readable }

export async function receivePart(id: string, userId: string, part: SentPart): Promise<{ number: number; again: boolean }> {
  const upload = await own(id, userId);
  assertReceiving(upload);
  if (!Number.isInteger(part.number) || part.number < 1 || part.number > upload.partCount) {
    throw AppError.badRequest(400, `This upload has parts 1 to ${upload.partCount}.`);
  }
  const size = part.number < upload.partCount ? upload.partBytes : Number(upload.sizeBytes) - upload.partBytes * (upload.partCount - 1);
  if (part.length !== size) throw AppError.badRequest(400, `Part ${part.number} has to be ${size} bytes long.`);

  // A part that is here is never written over: it could only be the same, or belong to another file.
  const here = await prisma.recordingUploadPart.findUnique({ where: { uploadId_number: { uploadId: id, number: part.number } } });
  if (here) {
    assertSamePart(here.sha256, part);
    return { number: part.number, again: true };
  }

  await passPart(upload, part, size);
  const still = await prisma.$transaction(async (tx) => {
    // Waits for a finish, a cancel or another part of this upload.
    await tx.$queryRaw`SELECT 1 FROM "recording_upload" WHERE "id" = ${id} FOR UPDATE`;
    const now = await tx.recordingUpload.findUniqueOrThrow({ where: { id }, select: { state: true, endsAt: true } });
    if (now.state !== 'RECEIVING' || now.endsAt <= new Date()) return now;
    const twin = await tx.recordingUploadPart.findUnique({ where: { uploadId_number: { uploadId: id, number: part.number } } });
    if (twin) assertSamePart(twin.sha256, part);
    else await tx.recordingUploadPart.create({ data: { uploadId: id, number: part.number, sha256: part.sha256 } });
    return null;
  });
  if (still) {
    // It reached the store after the rest had been removed.
    if (still.state === 'CANCELLED' || still.state === 'EXPIRED') await dropParts(upload).catch((err) => logger.warn({ err }, 'A late part could not be removed'));
    assertReceiving(still);
  }
  return { number: part.number, again: false };
}

function assertSamePart(sha256: string, part: SentPart): void {
  if (sha256 !== part.sha256) {
    throw AppError.conflict(409, `Part ${part.number} arrived before with other content. This is not the file the upload was started with.`);
  }
}

export async function finishUpload(id: string, userId: string): Promise<UploadView> {
  const before = await own(id, userId);
  // Asking twice is fine: the answer to the first request may have been lost.
  if (before.state === 'CHECKING' || before.state === 'RECORDED') return viewOf(before);
  const now = new Date();
  const finished = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT 1 FROM "recording_upload" WHERE "id" = ${id} FOR UPDATE`;
    const upload = await tx.recordingUpload.findUniqueOrThrow({ where: { id }, include: WITH_VIEW });
    if (upload.state === 'CHECKING' || upload.state === 'RECORDED') return null;
    assertReceiving(upload);
    const missing = upload.partCount - upload._count.parts;
    if (missing > 0) throw AppError.conflict(409, `${missing} of ${upload.partCount} parts are missing.`);
    await queueCheck(tx, upload);
    return tx.recordingUpload.update({ where: { id }, data: { state: 'CHECKING', sentAt: now, checkQueuedAt: now }, include: WITH_VIEW });
  });
  if (finished) await recordStep(finished, 'upload-finish', userId, { parts: finished.partCount });
  return viewOf(finished ?? (await own(id, userId)));
}

export async function queueCheck(tx: Pick<Prisma.TransactionClient, 'outboxEvent'>, upload: { id: string; caseId: string }): Promise<void> {
  await tx.outboxEvent.create({
    data: { topic: 'recording.sent', payload: { uploadId: upload.id, caseId: upload.caseId, runId: randomUUID() }, status: 'PENDING' },
  });
}

export async function cancelUpload(id: string, userId: string): Promise<UploadView> {
  const upload = await own(id, userId);
  if (upload.state === 'CANCELLED') return viewOf(upload);
  const { count } = await prisma.recordingUpload.updateMany({ where: { id, state: 'RECEIVING' }, data: { state: 'CANCELLED', endedAt: new Date() } });
  if (count === 0) assertReceiving(await own(id, userId));
  await recordStep(upload, 'upload-cancel', userId, { arrivedParts: upload._count.parts });
  // If the store does not answer, the next round takes the parts away.
  await cleanUp(id).catch((err) => logger.warn({ err, uploadId: id }, 'The parts of a cancelled upload are still in the file store'));
  return viewOf(await own(id, userId));
}
