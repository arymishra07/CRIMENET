/**
 * Every night the saved working state of chats that nobody continued for two days is cleared.
 *
 * Only that state goes: the questions, the answers and the summary stay with the case. How long
 * they are kept is a matter for the retention rules, not for this job. A case under legal hold is
 * left as it is.
 */

import { inngest } from '../client.js';
import { Prisma } from '../../generated/prisma/client.js';
import prisma from '../../lib/db.js';
import { logger } from '../../utils/logger.js';

export const cleanupExpiredThreads = inngest.createFunction(
  { 
    id: 'cleanup-expired-threads', 
    name: 'Cleanup Expired Chat Threads',
    triggers: [{ cron: '0 2 * * *' }] // daily at 02:00 UTC
  },
  async ({ step }: { step: any }) => {
    const cleared: number = await step.run('clear-expired-working-state', async () => {
      const held = await prisma.case.findMany({ where: { legalHold: true }, select: { id: true } });
      const result = await prisma.chatThread.updateMany({
        where: {
          expiresAt: { lt: new Date() },
          checkpointData: { not: Prisma.DbNull },
          caseId: { notIn: held.map((theCase) => theCase.id) },
        },
        data: { checkpointData: Prisma.DbNull },
      });
      return result.count;
    });

    logger.info({ cleared }, '[cleanup-expired-threads] Cleared the working state of old chats.');
    return { cleared };
  },
);
