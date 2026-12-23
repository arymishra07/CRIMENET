import { runStage, skipStage } from '../steps/run-stage.js';
import { featureState } from '../../config/features.js';
import { NOT_STARTED, isStarted } from '../../config/optional-parts.js';
import { env } from '../../env.js';
import { checkForFir } from '../../evidence/fir-check.js';
import { checkSignaturesStep } from '../../evidence/pdf-signatures.js';
import { anchorOriginalStep } from '../steps/anchor-original.step.js';
import { readPagesStep } from '../steps/read-pages.step.js';
import { chunkAndPersistStep } from '../steps/chunk-and-persist.step.js';
import { extractEntitiesStep } from '../steps/extract-entities.step.js';
import { embedAndIndexStep } from '../steps/embed-index.step.js';
import { linkEntitiesStep } from '../steps/link-entities.step.js';

export async function documentPipeline({ event, step }: any) {
  const { evidenceFileId, mimeType } = event.data;

  // 1. Anchor Original in Ledger
  await runStage(step, 'ANCHOR_ORIGINAL', evidenceFileId, async () => {
    await anchorOriginalStep({ evidenceFileId });
  });

  // Signatures of a PDF, on the received bytes, before anything converts them. A failure does not stop the reading.
  await checkSignaturesStep({ step, evidenceFileId });

  // A long PDF is read in parts. They are kept until PERSIST_CHUNKS puts them together.
  if (mimeType === 'application/pdf') await readPagesStep({ step, evidenceFileId });

  await textStages({ event, step });
}

/** Reading the text of a file and using it: shared by documents and images. */
export async function textStages({ event, step }: any) {
  const { evidenceFileId, caseId, mimeType, fileName } = event.data;

  // 2. Chunk and Persist to Postgres
  await runStage(step, 'PERSIST_CHUNKS', evidenceFileId, async () => {
    await chunkAndPersistStep({ evidenceFileId, caseId, fileName, mimeType });
  });

  // Before anything uses the text: whether this is an FIR that was added as something else.
  await runStage(step, 'FIR_CHECK', evidenceFileId, () => checkForFir(evidenceFileId));

  // 3. NLP Analysis & Extraction
  if (isStarted(env, 'names')) {
    await runStage(step, 'ANALYZE', evidenceFileId, async () => {
      await extractEntitiesStep({ evidenceFileId });
    });
  } else {
    await skipStage(step, 'ANALYZE', evidenceFileId, NOT_STARTED.names);
  }

  // 4. Entity Linking / Resolution. What a form says in its own fields is linked without the names service too.
  await runStage(step, 'LINK_ENTITIES', evidenceFileId, async () => {
    await linkEntitiesStep({ evidenceFileId, caseId });
  });

  // 5. Embed and index. Optional: without a provider the rest of the file is still usable,
  // and the chunks stay unsynced for the reconciler to index once one is set.
  const embeddings = featureState(env, 'embeddings');
  if (!embeddings.configured) {
    const reason = `Meaning-based search is not available for this file. Set ${embeddings.missing.join(', ')}.`;
    await skipStage(step, 'EMBED_INDEX', evidenceFileId, reason);
    return;
  }
  await runStage(step, 'EMBED_INDEX', evidenceFileId, async () => {
    await embedAndIndexStep({ evidenceFileId, caseId });
  });
}
