import { inngest } from '../inngest/client.js';
import { RiskEngineService } from '../insider/risk-engine.service.js';
import { JmlService } from '../insider/jml.service.js';
import { ReviewQueueService } from '../insider/review-queue.service.js';

export const insiderRiskCron = inngest.createFunction(
  { 
    id: 'insider-risk-cron',
    triggers: [{ cron: '*/5 * * * *' }]
  },
  async ({ step }: { step: any }) => {
    await step.run('evaluate-all-users', async () => {
      await RiskEngineService.evaluateAllUsers();
    });
  }
);

export const jmlCron = inngest.createFunction(
  { 
    id: 'jml-cron',
    triggers: [{ cron: '0 2 * * *' }]
  },
  async ({ step }: { step: any }) => {
    await step.run('disable-dormant-accounts', async () => {
      await JmlService.disableDormantAccounts();
    });

    await step.run('sample-review-queue', async () => {
      // 5% sampling
      await ReviewQueueService.sampleForReview(5);
    });
  }
);

