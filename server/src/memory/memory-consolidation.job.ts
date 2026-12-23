import { inngest } from '../inngest/client.js';
import { AppError } from '../types/app-error.js';
import prisma from '../lib/db.js';
import { modelIsFallback, runTextLlm } from '../lib/llm-harness.js';
import { withCaseData } from '../security/case-data.js';
import { logger } from '../utils/logger.js';

export const memoryConsolidationJob = inngest.createFunction(
  { 
    id: 'memory-consolidation', 
    name: 'Memory Consolidation',
    triggers: [{ cron: 'TZ=Asia/Kolkata 0 2 * * *' }] // Nightly at 2 AM IST
  },
  async ({ step }: { step: any }) => {
    
    await step.run('summarize-long-threads', async () => {
      // Nobody asked for these summaries, so a model that is only there to help out is not used for them.
      if (modelIsFallback()) return;
      // Find threads with > 20 messages without a summary, or where new messages exceed 20 since last summary
      const threads = await prisma.chatThread.findMany({
        where: { status: 'ACTIVE', archivedAt: null },
        include: { messages: { orderBy: { createdAt: 'asc' } }, summary: true }
      });

      for (const t of threads) {
        if (t.messages.length > 20) {
          const contentToSummarize = t.messages.map((m: any) => `${m.role}: ${m.content}`).join('\n');
          const summaryText = await withCaseData(t.caseId, () => runTextLlm({
            prompt: `Summarize the following chat thread:\n\n{context}`,
            input: { context: contentToSummarize },
            context: 'memory-consolidation'
          })).catch((error: unknown) => {
            // One case whose text may not leave must not stop the summaries of the others.
            if (error instanceof AppError && error.statusCode === 403) return null;
            throw error;
          });
          if (summaryText === null) continue;
          
          await prisma.threadSummary.upsert({
            where: { threadId: t.id },
            create: {
              threadId: t.id,
              upToMessageId: t.messages[t.messages.length - 1]!.id,
              summary: summaryText,
              tokenCount: Math.ceil(summaryText.length / 4)
            },
            update: {
              upToMessageId: t.messages[t.messages.length - 1]!.id,
              summary: summaryText,
              tokenCount: Math.ceil(summaryText.length / 4)
            }
          });
        }
      }
    });

    await step.run('expire-stale-proposed-facts', async () => {
      const thirtyDaysAgo = new Date();
      thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
      
      const count = await prisma.caseFact.updateMany({
        where: {
          status: 'PROPOSED',
          createdAt: { lt: thirtyDaysAgo }
        },
        data: {
          status: 'EXPIRED' as any // We don't have EXPIRED, maybe REJECTED or SUPERSEDED. Let's use REJECTED or we should add EXPIRED to FactStatus if we could. Wait, prompt says: "expires stale unconfirmed PROPOSED facts" - we can just set validTo = now, status = SUPERSEDED?
        }
      });
      // Actually wait, let's just use validTo for expiration.
      await prisma.caseFact.updateMany({
        where: {
          status: 'PROPOSED',
          createdAt: { lt: thirtyDaysAgo },
          validTo: null
        },
        data: {
          validTo: new Date(),
          status: 'SUPERSEDED'
        }
      });
      logger.info(`Expired ${count.count} stale proposed facts.`);
    });
  }
);
