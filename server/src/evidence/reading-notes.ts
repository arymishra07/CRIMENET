/** What was left out when a file was read, in sentences for the officer. Every place that says "read" says this as well. */
import type { Prisma } from '../generated/prisma/client.js';
import prisma from '../lib/db.js';

export const PICTURES = 'FILE_PICTURES';
/** Said by the document service, see `why_not_open` in analyze_ops.py. */
const LOCKED = 'The PDF is locked with a password';

export async function noteReading(evidenceFileId: string, stage: string, { note, complete }: { note: string; complete: boolean }): Promise<void> {
  const now = new Date();
  await prisma.evidenceStageLog.create({
    data: {
      evidenceFileId, stage, status: complete ? 'COMPLETED' : 'ERROR', error: complete ? null : note, startedAt: now, finishedAt: now,
      metrics: { note } satisfies Prisma.InputJsonObject,
    },
  });
  if (!complete) await prisma.evidenceFile.update({ where: { id: evidenceFileId }, data: { processingStatus: 'NEEDS_REVIEW' } });
}

/** From the last reading only: an earlier one may have failed at something that worked since. */
export async function readingNotes(evidenceFileId: string): Promise<{ readingNotes: string[]; needsPassword: boolean }> {
  const steps = await prisma.evidenceStageLog.findMany({
    where: { evidenceFileId, stage: { in: ['INIT', 'READ_PAGES', PICTURES] } }, orderBy: { startedAt: 'desc' }, take: 20,
    select: { stage: true, error: true, metrics: true },
  });
  const begun = steps.findIndex(({ stage }) => stage === 'INIT');
  const last = begun < 0 ? steps : steps.slice(0, begun);
  const pages = last.find(({ stage }) => stage === 'READ_PAGES');
  const notes = [pages?.error, ...last.filter(({ stage }) => stage === PICTURES).slice(0, 1).map(({ metrics }) => (metrics as { note?: string } | null)?.note)];
  const needsPassword = pages?.error?.startsWith(LOCKED) ?? false;
  return { readingNotes: needsPassword ? [] : notes.filter((note): note is string => Boolean(note)), needsPassword };
}
