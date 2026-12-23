import { inngest } from '../client.js';
import prisma from '../../lib/db.js';
import { getCaseCentrality } from '../../graph/analytics/centrality.service.js';
import { getCaseCommunities } from '../../graph/analytics/community.service.js';
import { predictLinks } from '../../graph/analytics/link-prediction.service.js';

export const computeAnalytics = inngest.createFunction(
  {
    id: 'compute-analytics',
    retries: 3,
    concurrency: 2,
    triggers: [{ event: 'analytics.compute' }],
  },
  async ({ event, step }) => {
    const { caseId, kind, graphVersion, topK } = event.data;
    
    await step.run(`compute-${kind}`, async () => {
      let payload;
      if (kind === 'centrality') {
        payload = await getCaseCentrality(caseId);
      } else if (kind === 'community') {
        payload = await getCaseCommunities(caseId);
      } else if (kind === 'link-prediction') {
        payload = await predictLinks(caseId, topK || 10);
      }
      
      if (payload) {
        await prisma.analyticsSnapshot.upsert({
          where: { caseId_kind: { caseId, kind } },
          create: {
            caseId,
            kind,
            graphVersion,
            payload: payload as any,
            computedAt: new Date()
          },
          update: {
            graphVersion,
            payload: payload as any,
            computedAt: new Date()
          }
        });
      }
    });

    return { success: true, caseId, kind };
  }
);
