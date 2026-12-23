import { inngest } from './client.js';
import { anchorAuditBatch } from '../audit/audit-anchor.service.js';

/** Just before midnight India time. A ledger that is down is tried again by the job runner. */
export const anchorAuditLog = inngest.createFunction(
  { id: 'anchor-audit-log', retries: 10, triggers: [{ cron: 'TZ=Asia/Kolkata 55 23 * * *' }] },
  async ({ step }) => step.run('anchor-batch', () => anchorAuditBatch()),
);
