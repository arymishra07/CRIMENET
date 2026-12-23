/**
 * Everything the application writes or removes in the file store is written down here first. The store's own log is held
 * against this list, see direct-access/announcements.ts: what is not on it was done by somebody else.
 */
import prisma from '../lib/db.js';
import { logger } from '../utils/logger.js';

/** Without the note nothing is written: a database that is away stops the write. */
export async function announced<T>(storageKey: string, kind: 'WRITE' | 'DELETE', act: () => Promise<T>): Promise<T> {
  const { id } = await prisma.announcedWrite.create({ data: { storageKey, kind }, select: { id: true } });
  let failed = true;
  try {
    const result = await act();
    failed = false;
    return result;
  } finally {
    // An open note only means that the write may still come, for a day at most.
    await prisma.announcedWrite.updateMany({ where: { id }, data: { endedAt: new Date(), failed } })
      .catch((err: unknown) => logger.warn({ err }, 'The end of a write to the file store was not noted'));
  }
}
