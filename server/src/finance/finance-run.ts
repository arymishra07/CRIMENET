/** How this module writes its runs. Every value it works from is part of the run's version. */
import { createHash } from 'node:crypto';
import prisma from '../lib/db.js';
import { currentRun, recordRun, type RunInfo, type RunResult } from '../provenance/check-run.service.js';

/** All financial comparisons, so that they can be listed together. */
export const COMPARISON_METHOD = 'exact-amounts';

export interface CurrentRun { id: string; version: number; methodVersion: string }

/** Read before the work begins: a run that finishes in between then makes this one start again. */
export async function runNow(caseId: string, topic: string): Promise<CurrentRun | null> {
  const run = await currentRun(caseId, topic);
  if (!run) return null;
  const { methodVersion } = await prisma.checkRun.findUniqueOrThrow({ where: { id: run.id }, select: { methodVersion: true } });
  return { ...run, methodVersion };
}

/**
 * The files alone do not fix the result: a file can be read better later, and an officer can record
 * something new about it. So `basis`, all that went in, is part of the version. The same basis as the
 * current run gives that run back; one that was current before gets a new run and counts again.
 */
export async function recordOn(
  now: CurrentRun | null,
  run: Omit<RunInfo, 'methodVersion'> & { ruleVersion: string; basis: unknown },
  result: RunResult,
): Promise<{ id: string; replayed: boolean }> {
  const { ruleVersion, basis, ...info } = run;
  const digest = createHash('sha256').update(JSON.stringify(basis)).digest('hex').slice(0, 16);
  const mine = `${ruleVersion}:${digest}`;
  if (now && now.methodVersion.split('@')[0] === mine) return { id: now.id, replayed: true };
  return recordRun({ ...info, methodVersion: now ? `${mine}@${now.version}` : mine, expectedVersion: now?.version ?? 0 }, result);
}
