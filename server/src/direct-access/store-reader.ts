/** Reads stored originals for the check: bytes, size and the time the store gives for them. Nothing here writes. */
import { HeadObjectCommand, ListObjectsV2Command, S3Client } from '@aws-sdk/client-s3';
import { createHash } from 'crypto';
import { env } from '../env.js';
import { openInPieces } from '../storage/read-in-pieces.js';
import { storeSettings } from '../storage/s3-client.js';
import { logger } from '../utils/logger.js';

const client = new S3Client({
  ...storeSettings,
  // The store keeps the checksum of the upload. For bytes changed on its disk the client would refuse to hand them over, and just those have to be read.
  responseChecksumValidation: 'WHEN_REQUIRED',
});

export type StoredBytes =
  | { state: 'READ'; sha256: string; sha512: string; size: bigint; changedAt: Date | null }
  | { state: 'MISSING' }
  | { state: 'ERROR' };

export async function hashStoredFile(key: string): Promise<StoredBytes> {
  try {
    const { body, changedAt } = await openInPieces(client, key);
    const [sha256, sha512] = [createHash('sha256'), createHash('sha512')];
    let size = 0n;
    for await (const chunk of body) {
      const bytes = Buffer.from(chunk as Uint8Array);
      size += BigInt(bytes.length);
      sha256.update(bytes);
      sha512.update(bytes);
    }
    // An empty object is read without an answer that has a time.
    const at = changedAt ?? (await client.send(new HeadObjectCommand({ Bucket: env.S3_BUCKET, Key: key }))).LastModified ?? null;
    return { state: 'READ', sha256: sha256.digest('hex'), sha512: sha512.digest('hex'), size, changedAt: at };
  } catch (err) {
    if (err instanceof Error && err.name === 'NoSuchKey') return { state: 'MISSING' };
    logger.warn({ err: err instanceof Error ? err.name : 'unknown' }, 'a stored file could not be read for its check');
    return { state: 'ERROR' };
  }
}

export interface ListedObject { key: string; size: bigint; changedAt: Date | null }

/** One page of names after the given one, in the order of the store. */
export async function listStored(after: string | null): Promise<{ objects: ListedObject[]; last: string | null }> {
  const page = await client.send(new ListObjectsV2Command({ Bucket: env.S3_BUCKET, ...(after ? { StartAfter: after } : {}) }));
  const objects = (page.Contents ?? []).flatMap((item) => item.Key ? [{ key: item.Key, size: BigInt(item.Size ?? 0), changedAt: item.LastModified ?? null }] : []);
  return { objects, last: page.IsTruncated ? objects.at(-1)?.key ?? null : null };
}
