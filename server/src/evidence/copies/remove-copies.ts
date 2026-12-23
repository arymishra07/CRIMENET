/** Takes files out of the store that did not become evidence. */
import prisma from '../../lib/db.js';
import { removeStored } from '../../storage/object-store.js';
import { logger } from '../../utils/logger.js';

/** A file that came in and was not recorded: a duplicate, or the database did not take it. The answer of the database can get lost, so it is asked. */
export async function dropUnrecorded(quarantineKey: string): Promise<void> {
  try {
    if (await prisma.storedCopy.findUnique({ where: { storageKey: quarantineKey }, select: { id: true } })) return;
    await removeStored(quarantineKey);
  } catch (err) {
    // The round over the copies removes it a day later.
    logger.warn({ err }, 'A file that was not recorded is still in quarantine');
  }
}

/**
 * All copies of an FIR that ended without a case. The caller has made sure that it is no evidence. False: its original is
 * just being made, so this has to be asked again later.
 */
export async function removeCopies(intake: { id: string; storageKey: string }): Promise<boolean> {
  const copies = await prisma.storedCopy.findMany({ where: { evidenceFileId: intake.id } });
  if (copies.some(({ claimedUntil }) => claimedUntil && claimedUntil > new Date())) return false;
  const names = new Set([intake.storageKey, ...copies.filter(({ state }) => state !== 'REMOVED').map(({ storageKey }) => storageKey)]);
  for (const name of names) await removeStored(name);
  await prisma.storedCopy.updateMany({ where: { evidenceFileId: intake.id }, data: { state: 'REMOVED', removedAt: new Date() } });
  return true;
}
