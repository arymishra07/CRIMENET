import { inngest } from './client.js';
import { filesToAnchor, retryEvidenceAnchor } from '../ledger/evidence-anchoring.service.js';

export const retryLedgerAnchor = inngest.createFunction(
  { id: 'retry-ledger-anchor', retries: 10, triggers: [{ event: 'ledger.anchor.retry' }] },
  async ({ event, step }) =>
    step.run('anchor', () => retryEvidenceAnchor(String(event.data.resourceId), String(event.data.payloadHash))),
);

/** Picks up fingerprints whose retries ran out, or that were never tried because the file is locked. */
export const anchorWaitingFiles = inngest.createFunction(
  { id: 'anchor-waiting-files', concurrency: { limit: 1 }, triggers: [{ cron: '*/15 * * * *' }] },
  async ({ step }) => {
    const files = await step.run('find-files', () => filesToAnchor());
    let recorded = 0;
    for (const file of files) {
      // One file the ledger will not take must not hold up the others.
      const done = await step.run(`anchor-${file.id}`, () => retryEvidenceAnchor(file.id, file.sha256Hash).then((r) => r === 'anchored', () => false));
      if (done) recorded++;
    }
    return { waiting: files.length, recorded };
  },
);
