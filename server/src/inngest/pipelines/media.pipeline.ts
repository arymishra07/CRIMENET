import { NonRetriableError } from 'inngest';
import prisma from '../../lib/db.js';
import { env } from '../../env.js';
import { makePlayingCopyStep, PLAYING_COPY_STAGE } from '../../evidence/media/playing-copy.js';
import { makePicturesStep, readTracksStep } from '../../evidence/media/read-media.js';
import { AppError } from '../../types/app-error.js';
import { anchorOriginalStep } from '../steps/anchor-original.step.js';
import { runStage } from '../steps/run-stage.js';

/** A damaged file stays damaged: only a service that failed is asked again. */
async function onceIfHopeless(work: () => Promise<void>): Promise<void> {
  try {
    await work();
  } catch (error) {
    if (error instanceof AppError && error.statusCode < 500) throw new NonRetriableError(error.message, { cause: error });
    throw error;
  }
}

/** Video and sound. No text is read, nobody is recognised, and no face or voice is looked for. */
export async function mediaPipeline({ event, step }: any) {
  const { evidenceFileId } = event.data;

  await runStage(step, 'ANCHOR_ORIGINAL', evidenceFileId, async () => {
    await anchorOriginalStep({ evidenceFileId });
  });
  // Without its tracks and times the file counts as failed.
  await runStage(step, 'MEDIA_READ', evidenceFileId, () => onceIfHopeless(() => readTracksStep(evidenceFileId)));
  try {
    await runStage(step, 'MEDIA_PICTURES', evidenceFileId, () => onceIfHopeless(() => makePicturesStep(evidenceFileId)));
  } catch {
    // The stage has recorded the reason. What was read before stands, and somebody has to look at the file.
    await step.run('media-needs-review', async () => {
      await prisma.evidenceFile.update({ where: { id: evidenceFileId }, data: { processingStatus: 'NEEDS_REVIEW' } });
    });
  }
  if (env.MEDIA_PLAYING_COPY) {
    // Last, because it takes the longest. Nothing that was read rests on it: the panel of the file says why there is none.
    await runStage(step, PLAYING_COPY_STAGE, evidenceFileId, () => onceIfHopeless(() => makePlayingCopyStep(evidenceFileId))).catch(() => undefined);
  }
}
