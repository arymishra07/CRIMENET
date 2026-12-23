import { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';
import { Upload } from '@aws-sdk/lib-storage';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { env } from '../env.js';
import { announced } from './announced-write.js';
import { openInPieces, openRange } from './read-in-pieces.js';
import { storeSettings } from './s3-client.js';
import type { Readable } from 'stream';

const s3Client = new S3Client(storeSettings);

export async function uploadStream(
  key: string,
  body: Readable | Buffer,
  contentType: string
): Promise<string> {
  const upload = new Upload({
    client: s3Client,
    params: {
      Bucket: env.S3_BUCKET,
      Key: key,
      Body: body,
      ContentType: contentType,
      // Only where the store supports the header: asking a store that does not makes it
      // refuse the upload.
      ...(env.S3_SSE ? { ServerSideEncryption: env.S3_SSE } : {}),
    },
  });

  await announced(key, 'WRITE', () => upload.done());
  return key;
}

export async function downloadStream(key: string): Promise<Readable> {
  return (await openInPieces(s3Client, key)).body;
}

export const downloadRange = (key: string, start: number, end: number): Readable => openRange(s3Client, key, start, end);

export async function getPresignedDownloadUrl(key: string, expiresInSeconds = 3600): Promise<string> {
  const command = new GetObjectCommand({
    Bucket: env.S3_BUCKET,
    Key: key,
  });

  return getSignedUrl(s3Client, command, { expiresIn: expiresInSeconds });
}
export async function downloadAsBuffer(key: string): Promise<Buffer> {
  const stream = await downloadStream(key);
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks);
}

/**
 * Takes out a file from quarantine, a working copy, or an FIR that never got a case. An FIR that did get one keeps its
 * key, so the caller has to make sure first that no evidence rests on it; every other key is refused here.
 */
export async function removeStored(key: string): Promise<void> {
  if (!/^(?:intake|quarantine|working)\/[^/]+\/[^/]+$/.test(key)) throw new Error('An original is never removed.');
  await announced(key, 'DELETE', () => s3Client.send(new DeleteObjectCommand({ Bucket: env.S3_BUCKET, Key: key })));
}
