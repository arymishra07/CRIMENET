import prisma from '../../lib/db.js';
import { logger } from '../../utils/logger.js';
import { finalIfAboutTheFile } from './final-failure.js';

export async function runStage<T>(
  step: any,
  stageName: string,
  evidenceFileId: string,
  operation: () => Promise<T>
): Promise<T> {
  return await step.run(stageName, async () => {
    // Check if it already successfully completed (idempotency fallback)
    const existing = await prisma.evidenceStageLog.findFirst({
      where: { evidenceFileId, stage: stageName, status: 'COMPLETED' }
    });
    
    // Inngest retries are handled naturally. If we start again, we'll log a new attempt
    const log = await prisma.evidenceStageLog.create({
      data: {
        evidenceFileId,
        stage: stageName,
        status: 'RUNNING',
        startedAt: new Date(),
      }
    });

    try {
      const result = await operation();
      
      await prisma.evidenceStageLog.update({
        where: { id: log.id },
        data: {
          status: 'COMPLETED',
          finishedAt: new Date()
        }
      });
      
      return result;
    } catch (err: any) {
      await prisma.evidenceStageLog.update({
        where: { id: log.id },
        data: {
          status: 'ERROR',
          finishedAt: new Date(),
          error: err.message || 'Unknown error'
        }
      });
      // Rethrow to let Inngest handle retries
      throw finalIfAboutTheFile(err);
    }
  });
}

/** Records that a stage did not run, and why, so nobody reads the file as fully processed. */
export async function skipStage(step: any, stageName: string, evidenceFileId: string, reason: string): Promise<void> {
  await step.run(stageName, async () => {
    const now = new Date();
    await prisma.evidenceStageLog.create({
      data: { evidenceFileId, stage: stageName, status: 'SKIPPED', startedAt: now, finishedAt: now, error: reason },
    });
  });
}
