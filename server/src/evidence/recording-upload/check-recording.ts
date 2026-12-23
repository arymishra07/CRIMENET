/**
 * The check after the last part. The stored file is read once from start to end: both fingerprints, the parts against
 * what the sender said about them, the size, the kind of content and, if it is small enough, the virus scan. Only then
 * does the evidence record exist.
 */
import { createHash } from 'node:crypto';
import { env } from '../../env.js';
import type { Prisma, RecordingUpload } from '../../generated/prisma/client.js';
import prisma from '../../lib/db.js';
import { versionFor } from '../../provenance/evidence-version.js';
import { downloadStream } from '../../storage/object-store.js';
import { joinParts, storedSize } from '../../storage/parts-store.js';
import { AppError } from '../../types/app-error.js';
import { receiptForSender } from '../../uploads/upload-receipts.js';
import { logger } from '../../utils/logger.js';
import { quarantined } from '../copies/places.js';
import { mayReadClosed, queueReading, settleScan } from '../scan-state.js';
import { TOO_LARGE, tooLargeForScanner } from '../scan-size.js';
import { settleFirstFir } from '../fir-of-case.js';
import type { CollectionBody } from '../times/times.schemas.js';
import { statementRow } from '../times/times.service.js';
import { NOT_SCANNED, startVirusScan, type Verdict } from '../virus-scan.js';
import { cleanUp } from './clean-up.js';
import { HEAD_BYTES, kindOfRecording } from './pass-part.js';
import { recordStep } from './recording-upload.service.js';

/** The file is not what was announced. Asking again would give the same answer. */
class Refused extends Error {}

interface Read { sha256: string; sha512: string; head: Buffer; verdict: Verdict; startedAt: Date }

async function readOnce(upload: RecordingUpload): Promise<Read> {
  const stated = new Map((await prisma.recordingUploadPart.findMany({ where: { uploadId: upload.id } })).map((part) => [part.number, part.sha256]));
  const startedAt = new Date();
  const whole = createHash('sha256');
  const long = createHash('sha512');
  const scan = env.CLAMAV_HOST && !tooLargeForScanner(upload.sizeBytes) ? startVirusScan(env.CLAMAV_HOST) : null;
  let head = Buffer.alloc(0);
  let size = 0;
  let part = createHash('sha256');
  const endPart = () => {
    const number = Math.ceil(size / upload.partBytes);
    if (part.digest('hex') !== stated.get(number)) throw new Refused(`Part ${number} in the file store is not the one that was sent, so the file was not added. Send it again.`);
    part = createHash('sha256');
  };
  try {
    for await (const chunk of await downloadStream(upload.storageKey)) {
      let bytes = chunk as Buffer;
      if (head.length < HEAD_BYTES) head = Buffer.concat([head, bytes.subarray(0, HEAD_BYTES - head.length)]);
      whole.update(bytes);
      long.update(bytes);
      await scan?.write(bytes);
      while (bytes.length > 0) {
        const room = upload.partBytes - (size % upload.partBytes);
        const piece = bytes.subarray(0, room);
        part.update(piece);
        size += piece.length;
        if (piece.length === room) endPart();
        bytes = bytes.subarray(room);
      }
    }
    if (size !== Number(upload.sizeBytes)) throw new Refused(`The stored file has ${size} bytes and not the ${upload.sizeBytes} that were announced, so it was not added. Send it again.`);
    if (size % upload.partBytes !== 0) endPart();
  } catch (error) {
    scan?.abort();
    throw error;
  }
  scan?.end();
  const verdict = scan ? await scan.result : env.CLAMAV_HOST ? TOO_LARGE : NOT_SCANNED;
  return { sha256: whole.digest('hex'), sha512: long.digest('hex'), head, verdict, startedAt };
}

function kindOf(head: Buffer): string {
  try {
    return kindOfRecording(head);
  } catch (error) {
    throw error instanceof AppError ? new Refused(error.message) : error;
  }
}

async function makeRecord(tx: Prisma.TransactionClient, upload: RecordingUpload, detectedMimeType: string, read: Read): Promise<string> {
  const { verdict } = read;
  const collection = upload.collection as CollectionBody | null;
  const existing = await tx.evidenceFile.findUnique({ where: { caseId_sha256Hash: { caseId: upload.caseId, sha256Hash: read.sha256 } } });
  if (existing) {
    // As for any upload: the case holds each file once, and a newer answer of the scanner counts for it.
    if (verdict.state !== 'SCAN_UNAVAILABLE') await settleScan(tx, existing.id, verdict);
    if (collection) await tx.collectionStatement.create({ data: statementRow(existing, upload.startedById, collection) });
    if (upload.sourceType && !existing.sourceType) {
      // As in evidence-intake: an FIR that was here already stays the FIR of the case.
      if (upload.sourceType === 'FIR') await settleFirstFir(tx, upload.caseId);
      await tx.evidenceFile.update({ where: { id: existing.id }, data: { sourceType: upload.sourceType } });
      if (upload.sourceType === 'FIR') await settleFirstFir(tx, upload.caseId);
    }
    return existing.id;
  }
  const flagged = verdict.state === 'QUARANTINED';
  // An upload that was started before files went to quarantine first is in the place of the original already.
  const inQuarantine = upload.storageKey.startsWith('quarantine/');
  const evidence = await tx.evidenceFile.create({
    data: {
      id: upload.id, caseId: upload.caseId, originalFileName: upload.fileName, declaredMimeType: upload.declaredMimeType, detectedMimeType,
      sizeBytes: upload.sizeBytes, sha256Hash: read.sha256, sha512Hash: read.sha512, origin: 'UPLOAD', ledgerState: 'PENDING',
      storageKey: inQuarantine ? `cases/${upload.caseId}/evidence/${upload.id}/original` : upload.storageKey,
      processingStatus: flagged ? 'QUARANTINED' : 'UPLOADED', processingError: flagged ? (verdict.details ?? null) : null,
      scanStatus: verdict.state, scanEngine: verdict.engine, sourceType: upload.sourceType, uploadedById: upload.startedById,
      version: { create: await versionFor(tx, { id: upload.id, caseId: upload.caseId }) },
      stageLogs: {
        create: [
          { stage: 'UPLOAD_IN_PARTS', status: 'COMPLETED', startedAt: upload.startedAt, finishedAt: upload.sentAt },
          { stage: 'FINGERPRINT', status: 'COMPLETED', startedAt: read.startedAt, finishedAt: new Date() },
          ...(verdict.state === 'CLEAN' || flagged ? [] : [{ stage: 'VIRUS_SCAN', status: verdict === TOO_LARGE ? 'SKIPPED' : 'ERROR', startedAt: read.startedAt, finishedAt: new Date(), error: verdict.details ?? 'No virus scanner is set up' }]),
        ],
      },
    },
  });
  if (inQuarantine) await tx.storedCopy.create({ data: quarantined(evidence, upload.storageKey) });
  if (collection) await tx.collectionStatement.create({ data: statementRow(evidence, upload.startedById, collection) });
  if (upload.sourceType === 'FIR') await settleFirstFir(tx, upload.caseId);
  if (mayReadClosed(evidence)) await queueReading(tx, evidence);
  return evidence.id;
}

/** Can run again at any point: the record is made by the one run that finds the upload still waiting. */
export async function checkRecording(uploadId: string): Promise<{ state: string }> {
  const upload = await prisma.recordingUpload.findUnique({ where: { id: uploadId } });
  if (!upload || upload.state !== 'CHECKING') return { state: upload?.state ?? 'UNKNOWN' };
  try {
    // An earlier run, or one next to this, may have joined the parts already.
    if ((await storedSize(upload.storageKey)) === null) {
      await joinParts(upload).catch(async (error) => {
        if ((await storedSize(upload.storageKey)) === null) throw error;
      });
    }
    const read = await readOnce(upload);
    if (upload.statedSha256 && upload.statedSha256 !== read.sha256) {
      throw new Refused('The stored file does not have the SHA-256 that was given when the upload was started, so it was not added. Send it again.');
    }
    const kind = kindOf(read.head);
    const evidenceFileId = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM "recording_upload" WHERE "id" = ${uploadId} FOR UPDATE`;
      const now = await tx.recordingUpload.findUniqueOrThrow({ where: { id: uploadId }, select: { state: true } });
      if (now.state !== 'CHECKING') return null;
      const made = await makeRecord(tx, upload, kind, read);
      await receiptForSender(tx, upload, made, read.sha256);
      await tx.recordingUpload.update({ where: { id: uploadId }, data: { state: 'RECORDED', evidenceFileId: made, endedAt: new Date(), problem: null } });
      return made;
    });
    if (evidenceFileId) {
      await recordStep(upload, 'upload-recorded', null, { evidenceFileId, duplicate: evidenceFileId !== uploadId, sha256: read.sha256, scan: read.verdict.state });
    }
  } catch (error) {
    if (!(error instanceof Refused)) throw error;
    const { count } = await prisma.recordingUpload.updateMany({ where: { id: uploadId, state: 'CHECKING' }, data: { state: 'FAILED', problem: error.message, endedAt: new Date() } });
    if (count > 0) await recordStep(upload, 'upload-check', null, { problem: error.message }, 'ERROR');
  }
  await cleanUp(uploadId).catch((err) => logger.warn({ err, uploadId }, 'The remains of an upload are still in the file store'));
  return { state: (await prisma.recordingUpload.findUniqueOrThrow({ where: { id: uploadId }, select: { state: true } })).state };
}
