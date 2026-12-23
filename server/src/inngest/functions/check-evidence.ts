import { inngest } from '../client.js';
import { checkRequested } from '../types.js';
import { findCopiesStep } from '../steps/find-copies.step.js';
import { mayOpen, SCAN_FIELDS } from '../../evidence/scan-state.js';
import { readFileTimesStep } from '../../evidence/times/read-file-times.js';
import prisma from '../../lib/db.js';

/** The checks somebody asked for on a file that was read before. See evidence/start-checks.ts. */
export const checkEvidence = inngest.createFunction(
  { id: 'check-evidence', retries: 3, concurrency: { limit: 1, key: 'event.data.caseId' }, triggers: [{ event: checkRequested }] },
  async ({ event, step }) => {
    const { evidenceFileId, caseId, mimeType } = event.data;
    // It may have been flagged, or found changed outside the application, after this was asked for.
    const open = await step.run('check-virus-scan', async () => {
      const file = await prisma.evidenceFile.findUnique({ where: { id: evidenceFileId }, select: SCAN_FIELDS });
      return file !== null && mayOpen(file);
    });
    if (!open) return { checked: null };
    await readFileTimesStep({ step, evidenceFileId, mimeType });
    await findCopiesStep({ step, evidenceFileId, caseId });
    return { checked: evidenceFileId };
  },
);
