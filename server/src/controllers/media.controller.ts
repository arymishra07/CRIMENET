/** Recordings: what was read from them, one moment as a picture, clock corrections and links to pictures. */
import { createHash } from 'node:crypto';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { sessionUser } from '../auth/session-user.js';
import { buildWatermarkText, renderTile } from '../dlp/watermark.service.js';
import { consumeViewerToken } from '../dlp/viewer-token.service.js';
import { assertStillMayView } from '../evidence/evidence-access.js';
import { withRecording } from '../evidence/copies/working-copy.js';
import { findFrameCandidates, reviewLink } from '../evidence/media/frame-match.js';
import { viewMoment, type MomentView } from '../evidence/media/media-service.client.js';
import { isRecording } from '../evidence/media/media-types.js';
import { correctClock, mediaOf, overviewOf } from '../evidence/media/media-view.service.js';
import { clockCorrectionBody, linkReviewBody, momentQuery } from '../evidence/media/media.schemas.js';
import { assertMayReadClosed, SCAN_FIELDS } from '../evidence/scan-state.js';
import prisma from '../lib/db.js';
import { AppError } from '../types/app-error.js';
import { AppResponse } from '../types/app-response.js';
import { noteAuditCase } from '../middleware/audit.middleware.js';

const signedIn = z.object({
  session: z.object({ id: z.string().optional() }).optional(),
  user: z.object({ name: z.string().optional(), email: z.string().optional() }),
});

export async function getMedia(req: Request, res: Response): Promise<void> {
  AppResponse.ok(res, 'Recording details retrieved', await mediaOf(req.params.id as string));
}

/** One moment of a recording as a picture that carries the viewer's name. */
export async function getMediaView(req: Request, res: Response): Promise<void> {
  const id = req.params.id as string;
  const user = sessionUser(req);
  const asked = momentQuery.safeParse(req.query);
  if (!asked.success) throw AppError.badRequest(400, asked.error.issues[0]?.message ?? 'The moment asked for is not valid');
  const { token, ...moment } = asked.data;

  const ip = (req.ip ?? '0.0.0.0').replace('::ffff:', '');
  const opened = await consumeViewerToken({ tokenId: token, userId: user.id, ip, userAgent: req.headers['user-agent'] ?? '' });
  if (opened.evidenceFileId !== id) throw AppError.forbidden(403, 'Token evidence mismatch.');
  const file = await prisma.evidenceFile.findUnique({
    where: { id },
    select: {
      id: true, caseId: true, sizeBytes: true, detectedMimeType: true, ...SCAN_FIELDS,
      case: { select: { classification: true, policeStation: { select: { name: true } } } },
    },
  });
  if (!file) throw AppError.notFound(404, 'Evidence not found');
  noteAuditCase(req, file.caseId);
  await assertStillMayView({ ...user, policeStationId: user.policeStationId ?? undefined }, file);
  assertMayReadClosed(file);
  if (!isRecording(file.detectedMimeType)) throw AppError.badRequest(400, 'This file is not a recording. Open it by page.');

  const who = signedIn.parse(req.session);
  const watermarkText = buildWatermarkText({
    userName: who.user.name ?? 'Unknown',
    userEmail: who.user.email ?? 'unknown@unknown',
    stationName: file.case.policeStation?.name ?? 'Unknown Station',
    sessionShort: (who.session?.id ?? 'unknown').slice(0, 8),
    ipHash: createHash('sha256').update(ip).digest('hex').slice(0, 8),
  });

  let view: Partial<MomentView> & { image: Buffer };
  if (moment.at === undefined && moment.pts === undefined) {
    const overview = await overviewOf(id);
    if (!overview) throw AppError.notFound(404, 'No overview was made of this recording. The steps of the file say why.');
    view = { image: await renderTile({ storageKey: overview.storageKey, page: 1, watermarkText, classification: file.case.classification }) };
  } else {
    view = await withRecording(id, (copy) => viewMoment({ ...copy, sizeBytes: file.sizeBytes }, moment, watermarkText));
  }
  res.set({
    'Content-Type': 'image/png',
    'Cache-Control': 'no-store, no-cache, must-revalidate',
    'X-Content-Type-Options': 'nosniff',
    ...(view.seconds ? { 'X-Media-Seconds': view.seconds } : {}),
    ...(view.pts ? { 'X-Media-Pts': view.pts } : {}),
    ...(view.previous ? { 'X-Media-Previous': view.previous } : {}),
    ...(view.next ? { 'X-Media-Next': view.next } : {}),
  });
  res.send(view.image);
}

export async function addClockCorrection(req: Request, res: Response): Promise<void> {
  const body = clockCorrectionBody.parse(req.body ?? {});
  AppResponse.created(res, 'Clock correction recorded', await correctClock(req.params.id as string, sessionUser(req).id, body));
}

export async function searchFrames(req: Request, res: Response): Promise<void> {
  AppResponse.ok(res, 'Videos compared', await findFrameCandidates(req.params.id as string, sessionUser(req).id));
}

export async function reviewFrameLink(req: Request, res: Response): Promise<void> {
  const { decision, reason } = linkReviewBody.parse(req.body ?? {});
  await reviewLink(req.params.linkId as string, sessionUser(req).id, decision, reason);
  AppResponse.created(res, 'Decision recorded', { decision });
}
