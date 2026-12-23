import { NOT_STARTED, isStarted } from '../../config/optional-parts.js';
import { env } from '../../env.js';
import { runStage, skipStage } from '../steps/run-stage.js';
import { anchorOriginalStep } from '../steps/anchor-original.step.js';
import { extractFacesStep } from '../steps/extract-faces.step.js';
import { textStages } from './document.pipeline.js';
import { hasTextReader } from './reader-for.js';

export async function imagePipeline({ event, step }: any) {
  const { evidenceFileId, caseId, fileName, mimeType } = event.data;

  await runStage(step, 'ANCHOR_ORIGINAL', evidenceFileId, async () => {
    await anchorOriginalStep({ evidenceFileId });
  });

  // Neither waits for the other: with the face service down a photographed paper is still read, and the
  // step that failed is still named.
  try {
    if (hasTextReader(mimeType)) await textStages({ event, step });
    else await skipStage(step, 'PERSIST_CHUNKS', evidenceFileId, 'Text is not read from this image format.');
  } finally {
    if (isStarted(env, 'faces')) {
      await runStage(step, 'FACES', evidenceFileId, async () => {
        await extractFacesStep({ evidenceFileId, caseId, fileName, mimeType });
      });
    } else {
      await skipStage(step, 'FACES', evidenceFileId, NOT_STARTED.faces);
    }
  }
}
