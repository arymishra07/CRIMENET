import { readWorkingCopy } from '../../evidence/copies/working-copy.js';
import { IMPORT_STAGE, importByItself } from '../../importers/import-by-itself.js';
import { openTable } from '../../importers/open-table.js';
import prisma from '../../lib/db.js';

/**
 * Opens the table, so that a file that is damaged, locked or no table says so now and not weeks later, and takes its rows
 * in when nothing about it is open. What is left to decide is written in the log of the file, and an officer imports it
 * through `/api/evidence/:id/import/*`.
 */
export async function processTabularStep({ evidenceFileId }: { evidenceFileId: string }) {
  await openTable(await readWorkingCopy(evidenceFileId));
  const done = await importByItself(evidenceFileId);
  if (!done.taken) {
    const now = new Date();
    await prisma.evidenceStageLog.create({
      data: { evidenceFileId, stage: IMPORT_STAGE, status: 'SKIPPED', startedAt: now, finishedAt: now, error: done.why },
    });
  }
  return done;
}
