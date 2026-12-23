/**
 * The copy of a recording that plays in a browser. It is made once by the closed reader, kept beside the original with a
 * fingerprint of its own, and marked as made from it. Nothing is concluded from it, and it is never given out as the evidence.
 */
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import type { ReadableStream } from 'node:stream/web';
import { z } from 'zod';
import { env } from '../../env.js';
import prisma from '../../lib/db.js';
import { AppError } from '../../types/app-error.js';
import { keepMadeFile } from '../../utils/artifact.js';
import { withRecording } from '../copies/working-copy.js';
import { askForPlayingCopy } from './media-service.client.js';
import { howPlayed, type MediaView } from './media.schemas.js';

export const PLAYING_COPY_STAGE = 'MEDIA_PLAYING_COPY';
const KIND = 'PLAYING_COPY';
const copyParams = z.object({ madeFrom: z.string(), how: howPlayed, mimeType: z.string(), sizeBytes: z.number().int().min(1) });

export async function storedPlayingCopy(evidenceFileId: string) {
  const row = await prisma.evidenceArtifact.findFirst({
    where: { evidenceFileId, kind: KIND }, orderBy: { createdAt: 'desc' }, select: { storageKey: true, sha256: true, params: true },
  });
  const params = copyParams.safeParse(row?.params);
  return row && params.success ? { storageKey: row.storageKey, sha256: row.sha256, ...params.data } : null;
}

/** What the web app is told. */
export async function playingCopyOf(evidenceFileId: string): Promise<MediaView['playing']> {
  const none = { reason: null, mimeType: null, how: null, sha256: null };
  if (!env.MEDIA_PLAYING_COPY) return { state: 'SWITCHED_OFF', ...none };
  const copy = await storedPlayingCopy(evidenceFileId);
  if (copy) return { state: 'READY', reason: null, mimeType: copy.mimeType, how: copy.how, sha256: copy.sha256 };
  const last = await prisma.evidenceStageLog.findFirst({
    where: { evidenceFileId, stage: PLAYING_COPY_STAGE }, orderBy: { startedAt: 'desc' }, select: { status: true, error: true },
  });
  return last?.status === 'ERROR' ? { state: 'FAILED', ...none, reason: last.error } : { state: 'NOT_MADE', ...none };
}

/** Hashes what passes, and breaks off before the end if it is not what was announced, so that a wrong copy is never completed. */
function whole(body: ReadableStream<Uint8Array>, sha256: string, size: number): Readable {
  async function* checked() {
    const digest = createHash('sha256');
    let seen = 0;
    for await (const chunk of Readable.fromWeb(body)) {
      const bytes = Buffer.from(chunk as Uint8Array);
      digest.update(bytes);
      seen += bytes.length;
      yield bytes;
    }
    if (seen !== size || digest.digest('hex') !== sha256) {
      throw AppError.serviceUnavailable(503, 'The copy that plays did not arrive whole. It is made again later.');
    }
  }
  return Readable.from(checked(), { objectMode: false });
}

export async function makePlayingCopyStep(evidenceFileId: string): Promise<void> {
  const file = await prisma.evidenceFile.findUnique({ where: { id: evidenceFileId }, select: { id: true, sha256Hash: true, sizeBytes: true } });
  if (!file) throw AppError.notFound(404, 'Evidence not found');
  if ((await storedPlayingCopy(file.id))?.madeFrom === file.sha256Hash) return;
  await withRecording(file.id, async (copy) => {
    const made = await askForPlayingCopy({ ...copy, sizeBytes: file.sizeBytes });
    const body = whole(made.body as unknown as ReadableStream<Uint8Array>, made.sha256, made.size);
    await keepMadeFile(file.id, KIND, { body, sha256: made.sha256, contentType: made.mimeType }, 'FFmpeg', made.tool, {
      madeFrom: file.sha256Hash, how: made.how, mimeType: made.mimeType, sizeBytes: made.size,
    });
  });
}
