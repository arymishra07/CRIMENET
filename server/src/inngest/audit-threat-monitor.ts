import { inngest } from './client.js';
import prisma from '../lib/db.js';
import { logger } from '../utils/logger.js';
import { threatAlerts } from './threat-rules.js';

export const auditThreatMonitor = inngest.createFunction(
  { 
    id: 'audit-threat-monitor',
    triggers: [{ cron: '*/5 * * * *' }]
  },
  async ({ step }) => {
    // 1. Fetch recent activity (last 5 mins) to find active users
    const recentActivity = await step.run('fetch-recent-activity', async () => {
      const fiveMinsAgo = new Date(Date.now() - 5 * 60 * 1000);
      return await prisma.auditLog.groupBy({
        by: ['userId'],
        where: {
          createdAt: { gte: fiveMinsAgo },
          userId: { not: null }
        },
        _count: { id: true },
      });
    });

    if (recentActivity.length === 0) return { checkedUsers: 0 };

    const activeUserIds = recentActivity.map(a => a.userId as string);

    await step.run('detect-anomalies', async () => {
      const fiveMinsAgo = new Date(Date.now() - 5 * 60 * 1000);
      const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
      const exports = { in: ['EXPORT' as const, 'CASE_EXPORT' as const] };
      let raised = 0;

      for (const userId of activeUserIds) {
        const found = threatAlerts({
          denialsLast5m: await prisma.auditLog.count({ where: { userId, outcome: 'DENIED', createdAt: { gte: fiveMinsAgo } } }),
          exportsLast5m: await prisma.auditLog.count({ where: { userId, action: exports, createdAt: { gte: fiveMinsAgo } } }),
          exportsLast30d: await prisma.auditLog.count({ where: { userId, action: exports, createdAt: { gte: thirtyDaysAgo } } }),
        });
        for (const alert of found) {
          // Not again while one of the same kind for this account is still open.
          if (await prisma.securityAlert.findFirst({ where: { userId, kind: alert.kind, status: 'OPEN' } })) continue;
          await prisma.securityAlert.create({ data: { userId, ...alert } });
          raised++;
        }
      }

      if (raised > 0) logger.warn(`[insider-threat] Generated ${raised} security alerts`);
    });

    return { checkedUsers: activeUserIds.length };
  }
);
