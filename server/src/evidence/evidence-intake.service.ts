import type { Readable } from 'stream';

import prisma from '../lib/db.js';
import { AppError } from '../types/app-error.js';
import { mayReadClosed, queueReading, settleScan } from './scan-state.js';
import { Prisma } from '../generated/prisma/client.js';
import type { EvidenceSourceType, FirAnswerKind } from '../generated/prisma/enums.js';
import { versionFor } from '../provenance/evidence-version.js';
import { quarantined } from './copies/places.js';
import { dropUnrecorded } from './copies/remove-copies.js';
import { receiveFile } from './receive-file.js';
import { answerAtUpload, recordAnswerAtUpload } from './fir-answer-at-upload.js';
import { settleFirstFir } from './fir-of-case.js';
import { statementRow } from './times/times.service.js';
import type { CollectionBody } from './times/times.schemas.js';

type OriginType = 'UPLOAD' | 'CHAT' | 'BULK';

interface IngestArgs {
  user: any;
  caseId: string;
  stream: Readable;
  fileName: string;
  declaredMime: string;
  origin: OriginType;
  sourceType?: EvidenceSourceType;
  /** The file of this case that this one is a corrected or newer copy of. */
  newVersionOf?: string;
  /** What the uploader states about how the file was collected. */
  collection?: CollectionBody;
  /** What the uploader says to "Is this an FIR?". */
  firAnswer?: FirAnswerKind;
  /** The uploader may add files and no more: nothing they say changes a file that is here already. */
  fileOnly?: boolean;
  /** Writes a receipt for an uploader who sees nothing else of the case. */
  receipt?: boolean;
}

/**
 * Two senders of the same file both look for it before either has stored it, and the index of the database lets
 * only one of them add it. The other one looks again and then finds it, as if it had come a moment later.
 */
async function storeOnce<T>(store: (tx: Prisma.TransactionClient) => Promise<T>, again = 3): Promise<T> {
  try {
    return await prisma.$transaction(store);
  } catch (error) {
    if (again > 0 && error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return storeOnce(store, again - 1);
    throw error;
  }
}

export async function ingest({
  user,
  caseId,
  stream,
  fileName,
  declaredMime,
  origin,
  sourceType,
  newVersionOf,
  collection,
  firAnswer,
  fileOnly = false,
  receipt = false,
}: IngestArgs) {
  // Before anything is stored: a refusal later would leave the bytes behind.
  if (newVersionOf && !(await prisma.evidenceFile.findFirst({ where: { id: newVersionOf, caseId }, select: { id: true } }))) {
    throw AppError.badRequest(400, 'The earlier version is not a file of this case.');
  }

  const file = await receiveFile({
    stream, fileName, declaredMime, keyOf: (id, ending) => `cases/${caseId}/evidence/${id}/original${ending}`,
  });
  const { verdict } = file;
  const receiptFor = async (tx: Prisma.TransactionClient, evidenceFileId: string) => (receipt
    ? (await tx.uploadReceipt.create({
        data: { caseId, evidenceFileId, uploadedById: user.id, fileName, sizeBytes: file.sizeBytes, sha256Hash: file.sha256Hash }, select: { id: true },
      })).id
    : undefined);

  // Deduplication & Transaction
  const stored = await storeOnce(async (tx) => {
    const existing = await tx.evidenceFile.findUnique({
      where: { caseId_sha256Hash: { caseId, sha256Hash: file.sha256Hash } }
    });

    if (existing) {
      // The same bytes: what the scanner says now holds for the file already here.
      if (verdict.engine) await settleScan(tx, existing.id, verdict);
      const receiptId = await receiptFor(tx, existing.id);
      // Return existing and omit creating outbox event. A type declared now fills an empty one.
      if (collection) await tx.collectionStatement.create({ data: statementRow(existing, user.id, collection) });
      if (firAnswer) {
        const said = await answerAtUpload(tx, existing, { answer: firAnswer, sourceType, wasHere: true, fileOnly }, user.id);
        return { ...(await tx.evidenceFile.findUniqueOrThrow({ where: { id: existing.id } })), ...said, duplicate: true, receiptId };
      }
      if (sourceType && !existing.sourceType) {
        // Before and after: an FIR that was here already stays the FIR of the case.
        if (sourceType === 'FIR') await settleFirstFir(tx, caseId);
        const typed = await tx.evidenceFile.update({ where: { id: existing.id }, data: { sourceType } });
        if (sourceType === 'FIR') await settleFirstFir(tx, caseId);
        return { ...typed, duplicate: true, receiptId };
      }
      const now = verdict.engine ? await tx.evidenceFile.findUniqueOrThrow({ where: { id: existing.id } }) : existing;
      return { ...now, duplicate: true, receiptId };
    }

    const evidence = await tx.evidenceFile.create({
      data: {
        id: file.id,
        caseId,
        originalFileName: fileName,
        declaredMimeType: file.declaredMimeType,
        detectedMimeType: file.detectedMimeType,
        sizeBytes: file.sizeBytes,
        sha256Hash: file.sha256Hash,
        sha512Hash: file.sha512Hash,
        processingStatus: verdict.state === 'QUARANTINED' ? 'QUARANTINED' : 'UPLOADED',
        processingError: verdict.state === 'QUARANTINED' ? verdict.details : null,
        ledgerState: 'PENDING',
        scanStatus: verdict.state,
        scanEngine: verdict.engine,
        storageKey: file.storageKey,
        origin,
        sourceType: firAnswer ? null : sourceType || null,
        suggestedSourceType: file.suggested,
        uploadedById: user?.id,
        version: { create: await versionFor(tx, { id: file.id, caseId }, newVersionOf) },
      }
    });

    await tx.storedCopy.create({ data: quarantined(file, file.quarantineKey) });
    if (collection) await tx.collectionStatement.create({ data: statementRow(evidence, user.id, collection) });
    const said = firAnswer && await answerAtUpload(tx, evidence, { answer: firAnswer, sourceType, wasHere: false }, user.id);
    if (sourceType === 'FIR') await settleFirstFir(tx, caseId);
    if (mayReadClosed(evidence)) await queueReading(tx, evidence);

    return { ...evidence, ...said, duplicate: false, receiptId: await receiptFor(tx, evidence.id) };
  }).catch(async (error: unknown) => {
    await dropUnrecorded(file.quarantineKey);
    throw error;
  });
  if (stored.duplicate) await dropUnrecorded(file.quarantineKey);
  if (firAnswer) await recordAnswerAtUpload(user.id, stored, firAnswer);
  return stored;
}
