/** Sends the copy of a recording that plays in the browser, whole or the part a player asks for. */
import { pipeline } from 'node:stream/promises';
import type { Request, Response } from 'express';
import { env } from '../env.js';
import { playingCopyOf, storedPlayingCopy } from '../evidence/media/playing-copy.js';
import { assertMayReadClosed, SCAN_FIELDS } from '../evidence/scan-state.js';
import prisma from '../lib/db.js';
import { noteAuditCase } from '../middleware/audit.middleware.js';
import { downloadRange } from '../storage/object-store.js';
import { AppError } from '../types/app-error.js';
import { logger } from '../utils/logger.js';

const WHY_NONE = {
  SWITCHED_OFF: 'Playing recordings is switched off on this server. Open the recording by its moments.',
  NOT_MADE: 'No copy that plays has been made of this recording yet.',
  FAILED: 'No copy that plays could be made of this recording.',
  READY: 'The copy that plays is not there any more.',
};

export async function getPlayingCopy(req: Request, res: Response): Promise<void> {
  const id = req.params.id as string;
  const file = await prisma.evidenceFile.findUnique({ where: { id }, select: { caseId: true, sizeBytes: true, detectedMimeType: true, ...SCAN_FIELDS } });
  if (!file) throw AppError.notFound(404, 'Evidence not found');
  noteAuditCase(req, file.caseId);
  assertMayReadClosed(file);
  const copy = env.MEDIA_PLAYING_COPY ? await storedPlayingCopy(id) : null;
  if (!copy) {
    const { state, reason } = await playingCopyOf(id);
    throw AppError.notFound(404, reason ?? WHY_NONE[state]);
  }

  const size = copy.sizeBytes;
  const asked = req.range(size, { combine: true });
  res.set({
    'Accept-Ranges': 'bytes', 'Content-Type': copy.mimeType, 'Content-Disposition': 'inline',
    'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', ETag: `"${copy.sha256}"`,
  });
  if (asked === -1) {
    res.status(416).set('Content-Range', `bytes */${size}`).end();
    return;
  }
  // Several parts in one answer are never asked for by a player. A header nobody understands is as good as none.
  const [part] = Array.isArray(asked) && asked.type === 'bytes' && asked.length === 1 ? asked : [];
  const { start, end } = part ?? { start: 0, end: size - 1 };
  if (part) res.status(206).set('Content-Range', `bytes ${start}-${end}/${size}`);
  res.set('Content-Length', String(end - start + 1));
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  try {
    await pipeline(downloadRange(copy.storageKey, start, end), res);
  } catch (error) {
    // A player that jumps to another moment hangs up in the middle of an answer. That is no failure.
    if (!res.headersSent) throw error;
    if ((error as NodeJS.ErrnoException).code !== 'ERR_STREAM_PREMATURE_CLOSE') logger.warn({ err: error }, 'The playing copy broke off');
    res.destroy();
  }
}
