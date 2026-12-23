/** Reads the pages of a stored PDF in small steps, before its text is used. */
import { invoke, NonRetriableError } from 'inngest';
import { z } from 'zod';
import { countUnread, forgetUnusable, giveUpTheRest, readNextPart, type Progress } from '../../evidence/page-readings.js';
import prisma from '../../lib/db.js';
import { inngest } from '../client.js';
import { finalIfAboutTheFile } from './final-failure.js';

const STAGE = 'READ_PAGES';
/** Reading time of one file, the waiting for a free place not counted. A 500 page scan needs about a third of it. */
const MOST_SECONDS = 3600;

type Outcome = Progress | { refusal: string };

/** Each part is a step of its own: it is tried again alone, and done parts stay done. */
export async function readAllPages({ step, evidenceFileId }: { step: any; evidenceFileId: string }): Promise<{ refusal?: string; unread?: number }> {
  const { file, logId } = await step.run('begin', async () => {
    const file = await prisma.evidenceFile.findUniqueOrThrow({ where: { id: evidenceFileId }, select: { id: true, sha256Hash: true } });
    await forgetUnusable(file);
    const log = await prisma.evidenceStageLog.create({ data: { evidenceFileId, stage: STAGE, status: 'RUNNING', startedAt: new Date() } });
    return { file, logId: log.id };
  });
  const note = (data: { status: string; error?: string | null; finishedAt?: Date | null; metrics?: { done: number; total: number } }) =>
    prisma.evidenceStageLog.update({ where: { id: logId }, data });

  let seconds = 0;
  for (let number = 1; ; number += 1) {
    const part: Outcome = await step.run(`part-${number}`, async () => {
      try {
        const { seconds, ...metrics } = await readNextPart(file);
        await note({ status: 'RUNNING', error: null, finishedAt: null, metrics });
        return { ...metrics, seconds };
      } catch (error) {
        const reason = error instanceof Error ? error.message : 'The pages could not be read';
        await note({ status: 'ERROR', error: reason, finishedAt: new Date() });
        if (finalIfAboutTheFile(error) instanceof NonRetriableError) return { refusal: reason };
        throw error;
      }
    });
    if ('refusal' in part) return part;
    seconds += part.seconds;
    if (part.done >= part.total) break;
    if (seconds > MOST_SECONDS) {
      await step.run('give-up-the-rest', () => giveUpTheRest(file));
      break;
    }
  }

  return step.run('end', async () => {
    const [unread, log, { pageCount }] = await Promise.all([
      countUnread(file),
      prisma.evidenceStageLog.findUniqueOrThrow({ where: { id: logId }, select: { metrics: true } }),
      prisma.evidenceFile.findUniqueOrThrow({ where: { id: evidenceFileId }, select: { pageCount: true } }),
    ]);
    const { total } = log.metrics as { total: number };
    const problems = [
      ...(unread ? [`${unread} of ${total} pages could not be read. The other pages were.`] : []),
      ...(pageCount && pageCount > total ? [`The file has ${pageCount} pages. Only the first ${total} were read.`] : []),
    ];
    await note({
      finishedAt: new Date(), metrics: { done: total - unread, total },
      ...(problems.length > 0 ? { status: 'ERROR', error: problems.join(' ') } : { status: 'COMPLETED' }),
    });
    return { unread };
  });
}

/** Of all files together, two parts are read at once: as many as the document service takes (limits.py). */
export const readEvidencePages = inngest.createFunction(
  { id: 'read-evidence-pages', retries: 3, concurrency: { limit: 2 }, triggers: [invoke(z.object({ evidenceFileId: z.string() }))] },
  ({ event, step }) => readAllPages({ step, evidenceFileId: event.data.evidenceFileId }),
);

export async function readPagesStep({ step, evidenceFileId }: { step: any; evidenceFileId: string }): Promise<void> {
  const { refusal } = await step.invoke('read-pages', { function: readEvidencePages, data: { evidenceFileId } });
  if (refusal) throw new NonRetriableError(refusal);
}
