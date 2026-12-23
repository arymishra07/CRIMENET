import { inngest } from './client.js';
import { filesToRescan, rescan } from '../evidence/rescan.service.js';

/** Looks again at files that no scanner has cleared yet. Does nothing while no scanner is set up. */
export const rescanEvidence = inngest.createFunction(
  { id: 'rescan-evidence', concurrency: { limit: 1 }, triggers: [{ cron: '*/10 * * * *' }] },
  async ({ step }) => {
    const ids = await step.run('find-files', () => filesToRescan());
    for (const id of ids) await step.run(`scan-${id}`, () => rescan(id, null));
    return { scanned: ids.length };
  },
);
