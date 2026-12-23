/**
 * The three places of one file in the store: `quarantine/` as it came in, the original made after a clean scan, and
 * `working/` for everything that reads it. `evidence_file.storageKey` is always the name of the original.
 */
import { extname } from 'node:path';
import prisma from '../../lib/db.js';

export const quarantineKey = (id: string, ending: string) => `quarantine/${id}/original${ending}`;
/** The ending stays: the document service tells the kind of a page by it. */
export const workingKey = (id: string, storageKey: string) => `working/${id}/copy${extname(storageKey)}`;

export interface Fingerprinted { id: string; storageKey: string; sizeBytes: bigint; sha256Hash: string; sha512Hash: string }

const received = ({ id, sizeBytes, sha256Hash, sha512Hash }: Omit<Fingerprinted, 'storageKey' | 'sizeBytes'> & { sizeBytes: bigint | number }) =>
  ({ evidenceFileId: id, sizeBytes: BigInt(sizeBytes), sha256: sha256Hash.toLowerCase(), sha512: sha512Hash.toLowerCase() });

/** The row that says a new file lies in quarantine. Written together with the row of the file. */
export const quarantined = (file: Parameters<typeof received>[0], storageKey: string) =>
  ({ ...received(file), place: 'QUARANTINE' as const, storageKey, state: 'KEPT' as const, madeAt: new Date() });

export const originalRow = (file: Fingerprinted) =>
  ({ ...received(file), place: 'ORIGINAL' as const, storageKey: file.storageKey, madeFrom: 'QUARANTINE' as const, state: 'MAKING' as const });

export const isGone = (error: unknown) => ['NoSuchKey', 'NotFound'].includes((error as { name?: string } | null)?.name ?? '');
export const goneIsNull = (error: unknown): null => {
  if (isGone(error)) return null;
  throw error;
};

/** Names under which the received bytes may lie, the right one first. Until the original was compared, what counts is in quarantine. */
async function keysOf(file: { id: string; storageKey: string }): Promise<string[]> {
  const copies = await prisma.storedCopy.findMany({
    where: { evidenceFileId: file.id, place: { in: ['QUARANTINE', 'ORIGINAL'] } }, select: { place: true, state: true, storageKey: true },
  });
  const waiting = copies.find(({ place }) => place === 'QUARANTINE')?.storageKey;
  const original = copies.find(({ place }) => place === 'ORIGINAL')?.state;
  if (!waiting || original === 'KEPT') return [file.storageKey];
  // Something else was found where the original belongs: that is looked at first.
  return original === 'DIFFERS' ? [file.storageKey, waiting] : [waiting, file.storageKey];
}

/**
 * Reads the received bytes where they lie. A file can move on while it is looked for, and a backup of the database can be
 * older than the one of the files, so a missing one is looked for in its other place too.
 */
export async function whereItLies<T>(file: { id: string; storageKey: string }, read: (storageKey: string) => Promise<T>, missing: (answer: T) => boolean): Promise<{ storageKey: string; answer: T }> {
  const keys = await keysOf(file);
  for (const storageKey of keys) {
    const answer = await read(storageKey);
    if (!missing(answer) || storageKey === keys.at(-1)) return { storageKey, answer };
  }
  throw new Error('A file has at least one name');
}

/** Notes that what lies there was compared with what was received. A file stored before copies were recorded gets its row here. */
export async function noteCompared(file: Fingerprinted, storageKey: string, matches: boolean): Promise<void> {
  const now = { comparedAt: new Date(), matches };
  const { count } = await prisma.storedCopy.updateMany({ where: { storageKey }, data: now });
  if (count > 0 || storageKey !== file.storageKey || (await prisma.storedCopy.count({ where: { evidenceFileId: file.id, place: 'QUARANTINE' } })) > 0) return;
  await prisma.storedCopy.createMany({ data: [{ ...originalRow(file), ...now, madeFrom: null, state: 'KEPT' }], skipDuplicates: true });
}
