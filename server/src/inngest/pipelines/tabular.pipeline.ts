import { runStage } from '../steps/run-stage.js';
import { anchorOriginalStep } from '../steps/anchor-original.step.js';
import { processTabularStep } from '../steps/process-tabular.step.js';

export async function tabularPipeline({ event, step }: any) {
  const { evidenceFileId } = event.data;

  await runStage(step, 'ANCHOR_ORIGINAL', evidenceFileId, async () => {
    await anchorOriginalStep({ evidenceFileId });
  });

  // Extract handles parsing the CSV and inserting entities/relationships directly
  await runStage(step, 'EXTRACT', evidenceFileId, async () => {
    await processTabularStep({ evidenceFileId });
  });
}
