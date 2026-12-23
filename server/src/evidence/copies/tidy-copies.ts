/** What a broken-off job or a later scan left to do, and copies that nobody needs any more. */
import { env } from '../../env.js';
import prisma from '../../lib/db.js';
import { removeStored } from '../../storage/object-store.js';
import { logger } from '../../utils/logger.js';
import { keepOriginal } from './keep-original.js';

const DAY = 86_400_000;
const AT_ONCE = 50;

/** One that fails must not hold up the others. */
async function each<T extends { id: string }>(items: T[], act: (item: T) => Promise<unknown>): Promise<number> {
  let done = 0;
  for (const item of items) await act(item).then(() => done++, (err: unknown) => logger.warn({ err, evidenceFileId: item.id }, 'A stored copy is not in order yet'));
  return done;
}

/** Files that a scan has cleared and that are still, or partly, in quarantine. Taken in any order, so that one that always fails lets the rest pass. */
async function moveOn(): Promise<number> {
  const waiting = await prisma.$queryRaw<Array<{ id: string }>>`
    SELECT q."evidenceFileId" AS "id" FROM "stored_copy" q
    LEFT JOIN "evidence_file" e ON e."id" = q."evidenceFileId"
    LEFT JOIN "fir_intake" i ON i."id" = q."evidenceFileId" AND i."state" = 'OPEN'
    WHERE q."place" = 'QUARANTINE' AND q."state" <> 'REMOVED' AND (
      (e."scanStatus" = 'CLEAN' AND e."processingStatus" <> 'QUARANTINED' AND coalesce(e."processingError", '') NOT LIKE '% FOUND' AND e."changedOutsideAt" IS NULL)
      OR (e."id" IS NULL AND i."scanStatus" = 'CLEAN'))
    ORDER BY random() LIMIT ${AT_ONCE}`;
  return each(waiting, ({ id }) => keepOriginal(id));
}

/** The server died after the bytes had come in, or a working copy was made, and before that was on record. The note of the write is all that is left of them. */
async function removeUnrecorded(now: Date): Promise<number> {
  const left = await prisma.$queryRaw<Array<{ id: string }>>`
    SELECT DISTINCT w."storageKey" AS "id" FROM "announced_write" w
    WHERE w."kind" = 'WRITE' AND (w."storageKey" LIKE 'quarantine/%' OR w."storageKey" LIKE 'working/%')
      AND w."announcedAt" BETWEEN ${new Date(now.getTime() - 30 * DAY)} AND ${new Date(now.getTime() - DAY)}
      AND NOT EXISTS (SELECT 1 FROM "stored_copy" c WHERE c."storageKey" = w."storageKey" AND c."state" <> 'REMOVED')
      AND NOT EXISTS (SELECT 1 FROM "recording_upload" u WHERE u."storageKey" = w."storageKey" AND u."cleanedAt" IS NULL)
      AND NOT EXISTS (SELECT 1 FROM "announced_write" d WHERE d."storageKey" = w."storageKey" AND d."kind" = 'DELETE' AND d."announcedAt" >= w."announcedAt" AND d."endedAt" IS NOT NULL AND NOT d."failed")
    LIMIT ${AT_ONCE}`;
  return each(left, ({ id }) => removeStored(id));
}

/** Not used for a while, or of a file that nobody may open now. It is made again when it is needed. */
async function removeWorkingCopies(now: Date): Promise<number> {
  const old = await prisma.$queryRaw<Array<{ id: string; storageKey: string }>>`
    SELECT w."id", w."storageKey" FROM "stored_copy" w
    LEFT JOIN "evidence_file" e ON e."id" = w."evidenceFileId"
    LEFT JOIN "fir_intake" i ON i."id" = w."evidenceFileId" AND i."state" = 'OPEN'
    WHERE w."place" = 'WORKING' AND w."state" = 'KEPT' AND (
      coalesce(w."usedAt", w."madeAt") < ${new Date(now.getTime() - env.WORKING_COPY_DAYS * DAY)}
      OR (e."id" IS NULL AND i."id" IS NULL) OR e."changedOutsideAt" IS NOT NULL OR e."processingStatus" = 'QUARANTINED')
    ORDER BY coalesce(w."usedAt", w."madeAt") LIMIT ${AT_ONCE * 4}`;
  return each(old, async ({ id, storageKey }) => {
    await removeStored(storageKey);
    await prisma.storedCopy.update({ where: { id }, data: { state: 'REMOVED', removedAt: now } });
  });
}

export async function tidyCopies(now = new Date()): Promise<{ movedOn: number; unrecorded: number; workingCopies: number }> {
  return { movedOn: await moveOn(), unrecorded: await removeUnrecorded(now), workingCopies: await removeWorkingCopies(now) };
}
