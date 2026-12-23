/**
 * Pictures of a case that look like a frame of one of its videos. What is found is a candidate: only an officer
 * says that they belong together, and gives a reason. The whole picture is compared, never a face in it.
 */
import prisma from '../../lib/db.js';
import { AppError } from '../../types/app-error.js';
import { withWorkingCopy } from '../copies/working-copy.js';
import { assertMayProve } from '../fir-check.js';
import { PICTURES } from '../picture-kinds.js';
import { mayReadClosed, assertMayOpen, SCAN_FIELDS } from '../scan-state.js';
import { EVIDENCE_FILES, KIND_FIELDS, WHAT_FIELDS } from '../what-file-is.js';
import { fingerprintPicture } from './media-service.client.js';
import type { PictureBits } from './media-report.js';

/** Most bits of 256 that may differ. A judgement, not measured: copies stay well below, other scenes well above. */
export const MOST_DIFFERENCE = 31;
/** Of 16 fields, how many must hold detail. A logo in the middle of a plain card fills fewer, on any number of videos. */
export const LEAST_DETAIL = 10;


export const comparable = (picture: PictureBits): boolean => picture.detail >= LEAST_DETAIL;

export function difference(a: string, b: string): number {
  let bits = 0;
  for (let i = 0; i < 64; i += 8) {
    let left = (parseInt(a.slice(i, i + 8), 16) ^ parseInt(b.slice(i, i + 8), 16)) >>> 0;
    for (; left; left &= left - 1) bits++;
  }
  return bits;
}

export interface ComparedFrame extends PictureBits { pts: bigint }

/** One candidate for a whole video, however many of its frames show the scene. */
export function closestFrame(picture: PictureBits, frames: ComparedFrame[]) {
  if (!comparable(picture)) return null;
  const alike = frames
    .filter(comparable)
    .map((frame) => ({ pts: frame.pts, distance: difference(picture.hash, frame.hash) }))
    .filter((frame) => frame.distance <= MOST_DIFFERENCE)
    .sort((a, b) => Number(a.pts - b.pts));
  if (alike.length === 0) return null;
  const best = alike.reduce((a, b) => (b.distance < a.distance ? b : a));
  return { ...best, matchingFrames: alike.length, firstPts: alike[0]!.pts, lastPts: alike.at(-1)!.pts };
}

export interface SearchResult {
  /** False: the picture is too plain, so nothing was compared. */
  comparable: boolean;
  comparedVideos: number;
  comparedFrames: number;
  /** Videos of the case that could not be compared, so nothing is known about them. */
  notCompared: Array<{ id: string; fileName: string }>;
  found: number;
}

export async function findFrameCandidates(pictureId: string, userId: string): Promise<SearchResult> {
  const picture = await prisma.evidenceFile.findUnique({
    where: { id: pictureId },
    select: { id: true, caseId: true, sizeBytes: true, detectedMimeType: true, ...SCAN_FIELDS, ...KIND_FIELDS },
  });
  if (!picture) throw AppError.notFound(404, 'Evidence not found');
  if (!PICTURES.includes(picture.detectedMimeType)) throw AppError.badRequest(400, 'Only a photograph or a screenshot can be looked for in a video.');
  assertMayOpen(picture);
  await assertMayProve(picture);

  const bits = await withWorkingCopy(picture.id, (copy) => fingerprintPicture({ ...copy, sizeBytes: picture.sizeBytes }));
  const result: SearchResult = { comparable: comparable(bits), comparedVideos: 0, comparedFrames: 0, notCompared: [], found: 0 };
  if (!result.comparable) return result;

  const videos = await prisma.evidenceFile.findMany({
    where: { caseId: picture.caseId, detectedMimeType: { startsWith: 'video/' }, ...EVIDENCE_FILES },
    select: {
      id: true, originalFileName: true, detectedMimeType: true, ...SCAN_FIELDS,
      mediaReadings: { orderBy: { createdAt: 'desc' }, take: 1, select: { id: true } },
    },
    orderBy: { uploadedAt: 'asc' },
  });
  for (const video of videos) {
    const readingId = video.mediaReadings[0]?.id;
    const frames = readingId && mayReadClosed(video)
      ? await prisma.mediaFrame.findMany({ where: { readingId }, select: { pts: true, hash: true, detail: true } })
      : [];
    if (!readingId || frames.length === 0) {
      result.notCompared.push({ id: video.id, fileName: video.originalFileName });
      continue;
    }
    result.comparedVideos++;
    result.comparedFrames += frames.length;
    const match = closestFrame(bits, frames);
    if (!match) continue;
    result.found++;
    await prisma.mediaFrameLink.createMany({
      data: [{ caseId: picture.caseId, pictureId, videoId: video.id, readingId, createdById: userId, ...match }],
      // Looked for before: the first candidate and what was decided about it stay.
      skipDuplicates: true,
    });
  }
  return result;
}

export async function caseIdOfLink(linkId: string): Promise<string | undefined> {
  const link = await prisma.mediaFrameLink.findUnique({ where: { id: linkId }, select: { caseId: true } });
  return link?.caseId;
}

export async function reviewLink(linkId: string, userId: string, decision: 'CONFIRMED' | 'REJECTED', reason: string): Promise<void> {
  if (decision === 'CONFIRMED') {
    const file = { select: { id: true, ...WHAT_FIELDS } };
    const link = await prisma.mediaFrameLink.findUniqueOrThrow({ where: { id: linkId }, select: { picture: file, video: file } });
    await assertMayProve(link.picture);
    await assertMayProve(link.video);
  }
  await prisma.mediaLinkReview.create({ data: { linkId, decision, reason, reviewedById: userId } });
}
