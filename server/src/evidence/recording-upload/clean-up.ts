/** Ends uploads whose time is over, and takes away what the store holds of uploads that became no evidence. */
import { audit } from '../../audit/audit.service.js';
import { Prisma } from '../../generated/prisma/client.js';
import prisma from '../../lib/db.js';
import { dropObject, dropParts } from '../../storage/parts-store.js';
import { logger } from '../../utils/logger.js';

const HOUR = 3_600_000;
/** A check that has not ended by then is asked for again, and after a day the upload has failed. */
const CHECK_AGAIN_AFTER = 2 * HOUR;
const CHECK_GIVEN_UP_AFTER = 24 * HOUR;
const ENDED = ['CANCELLED', 'EXPIRED', 'FAILED', 'RECORDED'] as const;

/**
 * Only for an upload that has ended, and only for the object it named itself. An object that any evidence file is
 * stored under is evidence and stays, whatever the upload says.
 */
export async function cleanUp(uploadId: string): Promise<void> {
  const upload = await prisma.recordingUpload.findUnique({ where: { id: uploadId } });
  if (!upload || upload.cleanedAt || !ENDED.some((state) => state === upload.state)) return;
  if ((await prisma.evidenceFile.count({ where: { OR: [{ id: upload.id }, { storageKey: upload.storageKey }] } })) === 0) {
    await dropParts(upload);
    // Cancelled and expired uploads were never joined, so there is no object.
    if (upload.state === 'FAILED' || upload.state === 'RECORDED') await dropObject(upload.storageKey);
  }
  // The statement is with the file by now, or belongs to nothing.
  await prisma.recordingUpload.update({ where: { id: upload.id }, data: { cleanedAt: new Date(), collection: Prisma.DbNull } });
}

const system = (upload: { id: string; caseId: string }, step: string, outcome: 'SUCCESS' | 'ERROR') =>
  audit.record({
    action: 'SYSTEM_TASK', actorType: 'SYSTEM', outcome, caseId: upload.caseId, resourceType: 'recording_upload', resourceId: upload.id, metadata: { step },
  });

/** One round. `queue` asks for the check of an upload again. */
export async function endOldUploads(queue: (upload: { id: string; caseId: string }) => Promise<void>, now = new Date()): Promise<{ expired: number; cleaned: number }> {
  let expired = 0;
  for (const upload of await prisma.recordingUpload.findMany({ where: { state: 'RECEIVING', endsAt: { lte: now } }, select: { id: true, caseId: true }, take: 200 })) {
    const { count } = await prisma.recordingUpload.updateMany({ where: { id: upload.id, state: 'RECEIVING' }, data: { state: 'EXPIRED', endedAt: now } });
    if (count === 0) continue;
    expired++;
    await system(upload, 'upload-expired', 'SUCCESS');
  }

  const waiting = await prisma.recordingUpload.findMany({
    where: { state: 'CHECKING', checkQueuedAt: { lte: new Date(now.getTime() - CHECK_AGAIN_AFTER) } }, select: { id: true, caseId: true, sentAt: true }, take: 200,
  });
  for (const upload of waiting) {
    if (upload.sentAt && now.getTime() - upload.sentAt.getTime() < CHECK_GIVEN_UP_AFTER) {
      await prisma.recordingUpload.update({ where: { id: upload.id }, data: { checkQueuedAt: now } });
      await queue(upload);
      continue;
    }
    const { count } = await prisma.recordingUpload.updateMany({
      where: { id: upload.id, state: 'CHECKING' },
      data: { state: 'FAILED', endedAt: now, problem: 'The file could not be checked for a whole day, so it was not added. Send it again.' },
    });
    if (count > 0) await system(upload, 'upload-check', 'ERROR');
  }

  let cleaned = 0;
  for (const { id } of await prisma.recordingUpload.findMany({ where: { state: { in: [...ENDED] }, cleanedAt: null }, select: { id: true }, orderBy: { endedAt: 'asc' }, take: 200 })) {
    // One that the store will not let go must not hold up the others.
    await cleanUp(id).then(() => cleaned++, (err) => logger.warn({ err, uploadId: id }, 'The remains of an upload are still in the file store'));
  }
  return { expired, cleaned };
}
