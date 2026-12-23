/**
 * Reads a stored object piece by piece. One long answer is taken off the network as fast as it comes, whether the reader
 * keeps up or not: a file of 1 GB then took 3 GB of memory and held up every other request.
 */
import { GetObjectCommand, type S3Client } from '@aws-sdk/client-s3';
import { Readable } from 'stream';
import { env } from '../env.js';

const PIECE = 8 * 1024 * 1024;

async function getPiece(client: S3Client, key: string, start: number, sameAs?: string, length = PIECE) {
  const response = await client.send(new GetObjectCommand({ Bucket: env.S3_BUCKET, Key: key, Range: `bytes=${start}-${start + length - 1}`, IfMatch: sameAs }));
  if (!response.Body) throw new Error(`Failed to download ${key} from S3.`);
  return { body: response.Body as Readable, size: Number(response.ContentRange?.split('/')[1] ?? 0), etag: response.ETag, changedAt: response.LastModified ?? null };
}

async function* restOf(client: S3Client, key: string, first: Awaited<ReturnType<typeof getPiece>>): AsyncGenerator<Buffer> {
  yield* first.body;
  for (let start = PIECE; start < first.size; start += PIECE) {
    yield* (await getPiece(client, key, start, first.etag)).body;
    // Lets waiting requests in between.
    await new Promise(setImmediate);
  }
}

/** The bytes from `start` to `end`, both counted, for a player that jumps to a moment. */
export function openRange(client: S3Client, key: string, start: number, end: number): Readable {
  async function* range(): AsyncGenerator<Buffer> {
    let etag: string | undefined;
    for (let at = start; at <= end; at += PIECE) {
      const piece = await getPiece(client, key, at, etag, Math.min(PIECE, end - at + 1));
      etag = piece.etag;
      yield* piece.body;
    }
  }
  return Readable.from(range(), { objectMode: false });
}

/** `changedAt` is the time the store gives for the object, and null for an empty one. */
export async function openInPieces(client: S3Client, key: string): Promise<{ body: Readable; changedAt: Date | null }> {
  try {
    const first = await getPiece(client, key, 0);
    // Also the way for a store that answers with everything at once.
    return { body: first.size > PIECE ? Readable.from(restOf(client, key, first), { objectMode: false }) : first.body, changedAt: first.changedAt };
  } catch (error) {
    // An empty object has no first piece.
    if ((error as { name?: string }).name !== 'InvalidRange') throw error;
    return { body: Readable.from([]), changedAt: null };
  }
}
