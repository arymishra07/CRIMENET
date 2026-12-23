import { inngest } from './client.js';
import { raiseSystemAlert } from '../insider/system-alert.js';
import { logger } from '../utils/logger.js';
import { verifyAuditLog } from '../audit/audit-verify.service.js';

export const verifyAuditChain = inngest.createFunction(
  {
    id: 'verify-audit-chain',
    triggers: [{ cron: '0 2 * * *' }]
  },
  async ({ step }) => {
    return await step.run('verify-chain', async () => {
      const check = await verifyAuditLog();
      if (check.status !== 'invalid') return check;

      logger.error({ failures: check.failures }, '[audit-verify] the audit chain is broken');
      await raiseSystemAlert('AUDIT_CHAIN_BROKEN', 'CRITICAL', 'audit-log', {
        invalidCount: check.invalidCount,
        firstSeq: check.failures[0]?.seq ?? null,
        anchoredMismatch: check.anchored.mismatched[0] ?? null,
      });
      return check;
    });
  }
);
