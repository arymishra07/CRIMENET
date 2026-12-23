/**
 * The bytes handed out as a working copy of an evidence file. A picture is delivered only with the
 * invisible mark in it. Of any other file the officer gets the redacted text, as in an export, or nothing:
 * the untouched original has its own download. The stored original is never altered.
 */
import { alreadyAudited } from '../audit/denial-marks.js';
import { audit } from '../audit/audit.service.js';
import { LEFT_OUT } from '../case-export/copy-words.js';
import { readPages } from '../case-export/package-plan.js';
import { copyName, redactedCopy } from '../case-export/redacted-copy.js';
import { readWorkingCopy } from '../evidence/copies/working-copy.js';
import type { EvidenceFile } from '../generated/prisma/client.js';
import { loadProtection } from '../sensitive/protected-text.js';
import { AppError } from '../types/app-error.js';
import { logger } from '../utils/logger.js';
import { deriveWatermarkId, embedInvisibleWatermark } from './watermark.service.js';

export interface WorkingCopy {
  bytes: Buffer;
  fileName: string;
  mimeType: string;
  /** Null when the copy carries no watermark. */
  watermarkId: string | null;
}

export type WorkingCopySource = Pick<
  EvidenceFile, 'id' | 'caseId' | 'originalFileName' | 'detectedMimeType' | 'sizeBytes' | 'pageCount' | 'processingStatus'
>;

/** Raster pictures. A vector drawing is text and holds no pixels to mark. */
const canCarryWatermark = (mimeType: string) => mimeType.startsWith('image/') && mimeType !== 'image/svg+xml';

export async function buildWorkingCopy(
  evidence: WorkingCopySource,
  userId: string,
  sessionId: string,
): Promise<WorkingCopy> {
  const mimeType = evidence.detectedMimeType ?? 'application/octet-stream';
  const stored = await readWorkingCopy(evidence.id);
  if (!canCarryWatermark(mimeType)) {
    const protection = await loadProtection(evidence.caseId);
    const result = await redactedCopy({ type: mimeType, sizeBytes: Number(evidence.sizeBytes), ...(await readPages(evidence)) }, stored, protection);
    if ('leftOut' in result) throw AppError.conflict(409, `There is no working copy of this file. ${LEFT_OUT[result.leftOut]} The original has its own download.`);
    const { copy } = result;
    return { bytes: Buffer.from(copy.text), fileName: copyName(evidence.originalFileName, copy.extension, protection, 1), mimeType: copy.mimeType, watermarkId: null };
  }

  try {
    const watermarkId = deriveWatermarkId({ userId, sessionId, evidenceFileId: evidence.id });
    const bytes = await embedInvisibleWatermark(stored, watermarkId);
    // The marked copy is always a PNG, whatever the original was.
    const fileName = `${evidence.originalFileName.replace(/\.[^./\\]*$/, '')}.png`;
    return { bytes, fileName, mimeType: 'image/png', watermarkId };
  } catch (error) {
    const failure = error instanceof Error ? error : new Error('The watermark could not be applied');
    await audit
      .record({
        action: 'EVIDENCE_DOWNLOAD',
        actorType: 'USER',
        outcome: 'ERROR',
        userId,
        caseId: evidence.caseId,
        resourceType: 'evidence',
        resourceId: evidence.id,
        metadata: { delivered: false, reason: failure.message },
      })
      .catch((err) => logger.error(err, '[audit] a refused download could not be recorded'));
    throw alreadyAudited(failure);
  }
}
