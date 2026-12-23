import { inngest } from './client.js';
import { flagUnreviewedBreakGlass } from '../access/break-glass.service.js';

export const flagBreakGlassReviews = inngest.createFunction(
  { id: 'flag-break-glass-reviews', triggers: [{ cron: '15 * * * *' }] },
  async ({ step }) => step.run('flag-unreviewed', async () => ({ flagged: await flagUnreviewedBreakGlass() })),
);
