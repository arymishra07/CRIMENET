/** The two readings of a stored recording. Both can run again: the same reader on the same bytes adds nothing new. */
import prisma from '../../lib/db.js';
import { AppError } from '../../types/app-error.js';
import { createAndAnchorArtifact } from '../../utils/artifact.js';
import { withRecording } from '../copies/working-copy.js';
import { makePictures, readRecording } from './media-service.client.js';
import { pictureTrack } from './media-report.js';

/** Raise it when the meaning of a report or of the picture bits changes. */
const READER = 2;
const versionOf = (toolVersion: string) => `FFmpeg ${toolVersion}, reader ${READER}`;

async function storedFile(id: string) {
  const file = await prisma.evidenceFile.findUnique({
    where: { id },
    select: { id: true, caseId: true, sha256Hash: true, sizeBytes: true },
  });
  if (!file) throw AppError.notFound(404, 'Evidence not found');
  return file;
}

const needsReview = (id: string) => prisma.evidenceFile.update({ where: { id }, data: { processingStatus: 'NEEDS_REVIEW' } });

/** Tracks, time stamps and the clocks in the file. */
export async function readTracksStep(evidenceFileId: string): Promise<void> {
  const file = await storedFile(evidenceFileId);
  const { sha256: _, frameTimes, ...report } = await withRecording(file.id, (copy) => readRecording({ ...copy, sizeBytes: file.sizeBytes }));
  const readerVersion = versionOf(report.toolVersion);
  if (frameTimes) {
    // Too long for a row: one number for every frame, in the ticks of the track.
    const content = JSON.stringify({ madeFrom: file.sha256Hash, track: pictureTrack(report)?.index, timeBase: pictureTrack(report)?.timeBase, pts: frameTimes });
    await createAndAnchorArtifact(file.id, 'FRAME_TIMES', content, 'FFmpeg', report.toolVersion, { madeFrom: file.sha256Hash });
  }
  await prisma.mediaReading.createMany({
    data: [{ evidenceFileId: file.id, caseId: file.caseId, readerVersion, report }],
    skipDuplicates: true,
  });
  if (report.problems.includes('PARTLY_UNREADABLE')) await needsReview(file.id);
}

/** An overview picture, stored beside the original and marked as made from it, and the bits of frames to compare. */
export async function makePicturesStep(evidenceFileId: string): Promise<void> {
  const file = await storedFile(evidenceFileId);
  const made = await withRecording(file.id, (copy) => makePictures({ ...copy, sizeBytes: file.sizeBytes }));
  const reading = await prisma.mediaReading.findUnique({
    where: { evidenceFileId_readerVersion: { evidenceFileId: file.id, readerVersion: versionOf(made.toolVersion) } },
    select: { id: true },
  });
  if (!reading) throw AppError.conflict(409, 'The tracks of this recording were read by another version of the reader. Read the file again.');
  await prisma.mediaFrame.createMany({
    data: made.frames.map((frame) => ({ readingId: reading.id, pts: BigInt(frame.pts), hash: frame.hash, detail: frame.detail })),
    skipDuplicates: true,
  });
  await createAndAnchorArtifact(file.id, 'MEDIA_OVERVIEW', Buffer.from(made.overview, 'base64'), 'FFmpeg', made.toolVersion, {
    madeFrom: file.sha256Hash, pts: made.overviewPts, method: made.method, partly: made.partly,
  });
  if (made.partly) await needsReview(file.id);
}
