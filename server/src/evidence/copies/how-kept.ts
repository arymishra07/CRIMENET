/** Says where a file lies and when it was last compared. */
import type { StoredCopy } from '../../generated/prisma/client.js';
import prisma from '../../lib/db.js';
import { scanStateOf, type ScannedFile } from '../scan-state.js';
import type { HowKept } from './how-kept.schemas.js';
import { isStoredTwice } from './working-copy.js';

const iso = (at: Date | null | undefined) => at?.toISOString() ?? null;

export function describeKept(file: ScannedFile & { uploadedAt: Date; scanEngine: string | null; sizeBytes: bigint }, by: string | null, copies: StoredCopy[]): HowKept {
  const at = (place: StoredCopy['place']) => copies.find((copy) => copy.place === place);
  const [waiting, original, working] = [at('QUARANTINE'), at('ORIGINAL'), at('WORKING')];
  const kept = original?.state === 'KEPT';
  // Until there is an original, what was last compared is the file as it came in.
  const last = kept || original?.state === 'DIFFERS' || !waiting ? original : waiting;
  return {
    received: { at: file.uploadedAt.toISOString(), by },
    scan: { state: scanStateOf(file), scanner: file.scanEngine },
    original: {
      state: !waiting ? 'STORED_BEFORE' : kept ? 'KEPT' : original?.state === 'DIFFERS' ? 'DIFFERS' : 'WAITS',
      keptAt: kept ? iso(original.madeAt) : null, comparedAt: iso(last?.comparedAt), matches: last?.matches ?? null,
    },
    working: {
      state: !isStoredTwice(file) ? 'TOO_LARGE' : working?.state === 'KEPT' ? 'MADE' : working ? 'REMOVED' : 'NOT_MADE',
      madeAt: iso(working?.madeAt), fromOriginal: working?.madeFrom === 'ORIGINAL', comparedAt: iso(working?.comparedAt), matches: working?.matches ?? null,
    },
  };
}

export async function howKept(file: Parameters<typeof describeKept>[0] & { id: string; uploadedById: string | null }): Promise<HowKept> {
  const [copies, by] = await Promise.all([
    prisma.storedCopy.findMany({ where: { evidenceFileId: file.id } }),
    file.uploadedById ? prisma.user.findUnique({ where: { id: file.uploadedById }, select: { name: true } }) : null,
  ]);
  return describeKept(file, by?.name ?? null, copies);
}
