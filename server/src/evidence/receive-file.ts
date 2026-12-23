/**
 * Takes in one file: what it really is, its size limit, its fingerprints, the virus scan and the store. Evidence of a
 * case and an FIR given before its case both come through here, so neither is checked less than the other.
 */
import { Readable, PassThrough } from 'stream';
import { once } from 'events';
import { createHash, randomUUID } from 'crypto';

import { env } from '../env.js';
import { uploadStream } from '../storage/object-store.js';
import { AppError } from '../types/app-error.js';
import type { EvidenceSourceType } from '../generated/prisma/enums.js';
import { quarantineKey } from './copies/places.js';
import { HEAD_BYTES, kindOfFile, wordsFor } from './file-kinds.js';
import { isRecording } from './media/media-types.js';
import { verdictForSize } from './scan-size.js';
import { NOT_SCANNED, startVirusScan, type Verdict } from './virus-scan.js';

/**
 * The first bytes of a stream. `ended` says the whole file is already in `head`: a short file
 * finishes while it is being read, and its `end` event will not fire a second time.
 */
function readHead(stream: Readable, want: number): Promise<{ head: Buffer; ended: boolean }> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    const done = (ended: boolean) => {
      stream.off('data', onData);
      stream.off('end', onEnd);
      stream.off('error', reject);
      resolve({ head: Buffer.concat(chunks), ended });
    };
    const onEnd = () => done(true);
    const onData = (chunk: Buffer) => {
      chunks.push(chunk);
      size += chunk.length;
      if (size >= want) {
        stream.pause();
        done(false);
      }
    };
    stream.on('data', onData);
    stream.once('end', onEnd);
    stream.once('error', reject);
  });
}

export interface ReceivedFile {
  /** New, and part of the storage key. */
  id: string;
  /** Of the original, which is made after a clean scan. Until then nothing lies there. */
  storageKey: string;
  /** Where the file lies now. */
  quarantineKey: string;
  declaredMimeType: string;
  detectedMimeType: string;
  sizeBytes: number;
  sha256Hash: string;
  sha512Hash: string;
  verdict: Verdict;
  /** What kind of evidence its first bytes look like. */
  suggested: EvidenceSourceType | undefined;
}

export async function receiveFile({ stream, fileName, declaredMime, keyOf, onlyMimes, onlyWords }: {
  stream: Readable;
  fileName: string;
  declaredMime: string;
  keyOf: (id: string, ending: string) => string;
  /** Kinds taken here, when fewer than usual. */
  onlyMimes?: readonly string[];
  /** What to say then. */
  onlyWords?: string;
}): Promise<ReceivedFile> {
  const { head: headBuffer, ended } = await readHead(stream, HEAD_BYTES);
  const { mimeType: detectedMime, ending: ext } = await kindOfFile(headBuffer, fileName, declaredMime);
  if (onlyMimes && !onlyMimes.includes(detectedMime)) {
    throw AppError.badRequest(400, `${fileName} is ${wordsFor(detectedMime)}. ${onlyWords ?? 'That kind of file cannot be given here.'}`);
  }

  const hash256Stream = createHash('sha256');
  const hash512Stream = createHash('sha512');
  const s3UploadStream = new PassThrough();
  const scan = env.CLAMAV_HOST ? startVirusScan(env.CLAMAV_HOST) : null;
  const maxBytes = env.EVIDENCE_MAX_MB * 1024 * 1024;
  let totalBytes = 0;

  const evidenceFileId = randomUUID();
  const inQuarantine = quarantineKey(evidenceFileId, ext);

  const uploaded = uploadStream(inQuarantine, s3UploadStream, detectedMime);
  const uploadFailed = new Promise<never>((_, reject) => uploaded.catch(reject));
  uploadFailed.catch(() => {}); // Awaited below; not every upload gets that far.

  const consume = async (chunk: Buffer) => {
    totalBytes += chunk.length;
    if (totalBytes > maxBytes) {
      throw AppError.badRequest(413, `The file is larger than ${env.EVIDENCE_MAX_MB} MB, the most one file may have`);
    }
    hash256Stream.update(chunk);
    hash512Stream.update(chunk);
    await scan?.write(chunk);
    // Waits for the store, so that a large file never piles up in memory.
    if (!s3UploadStream.write(chunk)) await Promise.race([once(s3UploadStream, 'drain'), uploadFailed]);
  };

  try {
    if (headBuffer.length > 0) await consume(headBuffer);
    // A small file can finish while its type is being worked out, and then there is nothing left to read.
    if (!ended && !stream.readableEnded) {
      // The stream belongs to the caller, who reads on past a file that is refused.
      for await (const chunk of stream.iterator({ destroyOnReturn: false })) await consume(chunk as Buffer);
    }
    s3UploadStream.end();
    scan?.end();
  } catch (err) {
    s3UploadStream.destroy(err as Error);
    scan?.abort();
    await uploaded.catch(() => {});
    throw err;
  }

  await uploaded;
  // Without a scanner, or with one that does not answer, the file is kept but counts as not scanned.
  const verdict = scan ? verdictForSize(await scan.result, totalBytes) : NOT_SCANNED;

  const sha256 = hash256Stream.digest('hex');
  const sha512 = hash512Stream.digest('hex');

  let suggested: EvidenceSourceType | undefined = undefined;
  const headStr = headBuffer.toString('utf-8', 0, 4100).toLowerCase();

  if (isRecording(detectedMime)) {
    // Its first bytes are no text, and what a recording shows is for the officer to say.
  } else if (detectedMime.startsWith('image/')) {
    suggested = 'PHOTO';
  } else if (detectedMime === 'application/json') {
    suggested = 'SOCIAL_MEDIA';
  } else if (headStr.includes('caller') || headStr.includes('imei') || headStr.includes('cell_id')) {
    suggested = 'CDR';
  } else if (headStr.includes('account') && (headStr.includes('balance') || headStr.includes('transaction') || headStr.includes('deposit'))) {
    suggested = 'BANK_STATEMENT';
  } else if (headStr.includes('first information report') || headStr.includes('police station')) {
    suggested = 'FIR';
  }

  return {
    id: evidenceFileId, storageKey: keyOf(evidenceFileId, ext), quarantineKey: inQuarantine, declaredMimeType: declaredMime, detectedMimeType: detectedMime,
    sizeBytes: totalBytes, sha256Hash: sha256, sha512Hash: sha512, verdict, suggested,
  };
}
