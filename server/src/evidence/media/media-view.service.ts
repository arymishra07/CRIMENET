/** Everything known about one recording, or about a picture's links to recordings, for the officers of its case. */
import prisma from '../../lib/db.js';
import { AppError } from '../../types/app-error.js';
import { mediaReport, secondsOf } from './media-report.js';
import type { MediaView } from './media.schemas.js';
import { isRecording } from './media-types.js';
import { playingCopyOf } from './playing-copy.js';

/** What makePicturesStep wrote beside the overview. */
interface OverviewParams { pts?: number[]; method?: string; partly?: boolean }

export const overviewOf = (evidenceFileId: string) =>
  prisma.evidenceArtifact.findFirst({
    where: { evidenceFileId, kind: 'MEDIA_OVERVIEW' },
    orderBy: { createdAt: 'desc' },
    select: { storageKey: true, sha256: true, params: true },
  });

const named = { select: { id: true, originalFileName: true } } as const;

export async function mediaOf(evidenceFileId: string): Promise<MediaView> {
  const [reading, overview, playing, corrections, links] = await Promise.all([
    prisma.mediaReading.findFirst({
      where: { evidenceFileId },
      orderBy: { createdAt: 'desc' },
      include: { _count: { select: { frames: true } } },
    }),
    overviewOf(evidenceFileId),
    playingCopyOf(evidenceFileId),
    prisma.mediaClockCorrection.findMany({ where: { evidenceFileId }, orderBy: { createdAt: 'desc' } }),
    prisma.mediaFrameLink.findMany({
      where: { OR: [{ pictureId: evidenceFileId }, { videoId: evidenceFileId }] },
      include: { picture: named, video: named, reading: { select: { report: true } }, reviews: { orderBy: { createdAt: 'desc' } } },
      orderBy: [{ distance: 'asc' }, { createdAt: 'asc' }],
      take: 100,
    }),
  ]);
  const report = reading ? mediaReport.parse(reading.report) : null;

  const ids = [...corrections.map((c) => c.createdById), ...links.flatMap((link) => link.reviews.map((r) => r.reviewedById))];
  const officers = ids.length ? await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }) : [];
  const by = (id: string) => ({ id, name: officers.find((officer) => officer.id === id)?.name ?? null });
  const made = (overview?.params ?? {}) as OverviewParams;

  return {
    reading: reading && report && { readAt: reading.createdAt.toISOString(), readerVersion: reading.readerVersion, report },
    overview: overview && report && {
      method: made.method ?? 'UNKNOWN',
      partly: made.partly ?? false,
      comparedFrames: reading!._count.frames,
      sha256: overview.sha256,
      moments: (made.pts ?? []).map((pts) => ({ pts: String(pts), seconds: secondsOf(pts, report) })),
    },
    playing,
    corrections: corrections.map((c) => ({
      id: c.id, startsAt: c.startsAt.toISOString(), enteredAs: c.enteredAs, source: c.source, reason: c.reason,
      by: by(c.createdById), at: c.createdAt.toISOString(),
    })),
    links: links.map((link) => {
      const from = mediaReport.parse(link.reading.report);
      return {
        id: link.id,
        state: link.reviews[0]?.decision ?? 'CANDIDATE',
        picture: { id: link.picture.id, fileName: link.picture.originalFileName },
        video: { id: link.video.id, fileName: link.video.originalFileName },
        pts: String(link.pts),
        seconds: secondsOf(link.pts, from),
        distance: link.distance,
        matchingFrames: link.matchingFrames,
        firstSeconds: secondsOf(link.firstPts, from),
        lastSeconds: secondsOf(link.lastPts, from),
        reviews: link.reviews.map((r) => ({ decision: r.decision, reason: r.reason, by: by(r.reviewedById), at: r.createdAt.toISOString() })),
      };
    }),
  };
}

/** Adds a statement about the real time. The clock that stands in the file is neither changed nor hidden by it. */
export async function correctClock(
  evidenceFileId: string, userId: string, given: { startsAt: string; source: string; reason: string },
): Promise<{ id: string }> {
  const file = await prisma.evidenceFile.findUnique({ where: { id: evidenceFileId }, select: { caseId: true, detectedMimeType: true } });
  if (!file) throw AppError.notFound(404, 'Evidence not found');
  if (!isRecording(file.detectedMimeType)) throw AppError.badRequest(400, 'Only a video or sound recording has a clock to correct.');
  const startsAt = new Date(given.startsAt);
  if (startsAt.getTime() > Date.now()) throw AppError.badRequest(400, 'A recording cannot start in the future.');
  return prisma.mediaClockCorrection.create({
    data: {
      evidenceFileId, caseId: file.caseId, startsAt, enteredAs: given.startsAt, source: given.source, reason: given.reason, createdById: userId,
    },
    select: { id: true },
  });
}
