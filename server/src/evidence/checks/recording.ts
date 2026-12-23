/** Video and sound: whether the recording could be read whole, and pictures that look like a moment of it. */
import prisma from '../../lib/db.js';
import { mediaReport } from '../media/media-report.js';
import { isRecording } from '../media/media-types.js';
import { entry, iso, type CheckReader } from './check-reader.js';
import type { CheckState } from './checks.schemas.js';

export const recording: CheckReader = {
  async read(file) {
    if (!isRecording(file.detectedMimeType)) return { checks: [] };
    const [row, steps] = await Promise.all([
      prisma.mediaReading.findFirst({ where: { evidenceFileId: file.id }, orderBy: { createdAt: 'desc' }, select: { report: true, readerVersion: true, createdAt: true } }),
      prisma.evidenceStageLog.findMany({ where: { evidenceFileId: file.id, stage: { in: ['MEDIA_READ', 'MEDIA_PICTURES'] } }, orderBy: { startedAt: 'desc' }, distinct: ['stage'], select: { stage: true, status: true } }),
    ]);
    const hasFailed = (stage: string) => steps.some((step) => step.stage === stage && step.status === 'ERROR');
    const report = row && mediaReport.safeParse(row.report);
    const problems = report?.success ? report.data.problems : [];
    const [state, text]: [CheckState, string] =
      !row ? (hasFailed('MEDIA_READ') ? ['FAILED', 'The recording could not be read.'] : ['NOT_FINISHED', 'The recording has not been read yet.'])
      : !report?.success ? ['FAILED', 'What was read from the recording is not in a known form.']
      : problems.includes('PARTLY_UNREADABLE') ? ['NEEDS_OFFICER', 'A part of the recording could not be read.']
      : problems.includes('MORE_PICTURE_TRACKS') ? ['NEEDS_OFFICER', 'The file holds more than one picture track, and only one of them is shown.']
      : problems.includes('TIMES_JUMP_BACK') ? ['NEEDS_OFFICER', 'The times in the recording jump back at some place, as when two recordings are joined or a camera is set to another time.']
      : problems.includes('NO_OWN_TIMES') ? ['NEEDS_OFFICER', 'The file states no times. They are counted from the number of pictures, so they are only as good as the rate that is assumed.']
      : hasFailed('MEDIA_PICTURES') ? ['FAILED', 'The recording was read, but its pictures could not be made.']
      : ['NO_PROBLEM_FOUND', 'The recording could be read from beginning to end.'];
    return { checks: [entry(file, 'recording', 'Reading of the recording', 'RECORDING', state, text, { at: iso(row?.createdAt), rule: row && { id: 'recording-reader', version: row.readerVersion } })] };
  },
};

/** The search is started by an officer and leaves nothing behind when it finds nothing, so only a find can be told. */
export const likePictures: CheckReader = {
  async read(file) {
    const links = await prisma.mediaFrameLink.findMany({
      where: { caseId: file.caseId, OR: [{ pictureId: file.id }, { videoId: file.id }] }, orderBy: { createdAt: 'desc' },
      select: { createdAt: true, reviews: { orderBy: { createdAt: 'desc' }, take: 1, select: { decision: true } } },
    });
    if (links.length === 0) return { checks: [] };
    const open = links.filter(({ reviews }) => reviews.length === 0).length;
    const [state, text]: [CheckState, string] = open
      ? ['NEEDS_OFFICER', `${open === 1 ? 'One picture looks' : `${open} pictures look`} like a moment of a video. An officer has to decide on it.`]
      : ['NO_PROBLEM_FOUND', 'An officer has decided on every picture that looks like a moment of a video.'];
    return { checks: [entry(file, 'like-pictures', 'Pictures that look like a moment of a video', isRecording(file.detectedMimeType) ? 'RECORDING' : 'FILE', state, text, { at: iso(links[0]!.createdAt) })] };
  },
};
