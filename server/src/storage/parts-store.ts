/**
 * One large object written to the store in parts, with the multipart calls every S3-compatible store has. The store
 * keeps the parts apart until they are joined; before that nothing can be read under the key.
 */
import {
  AbortMultipartUploadCommand, CompleteMultipartUploadCommand, CreateMultipartUploadCommand, DeleteObjectCommand, HeadObjectCommand,
  ListPartsCommand, S3Client, UploadPartCommand, type CompletedPart,
} from '@aws-sdk/client-s3';
import type { Readable } from 'node:stream';
import { env } from '../env.js';
import { announced } from './announced-write.js';
import { storeSettings } from './s3-client.js';

const store = new S3Client(storeSettings);
/**
 * For the bytes of a part, which pass through as a stream. A stream can be sent only once, so a failure is the
 * sender's to repeat. The checksum is the one below; a second one at the end of the stream is not known to every store.
 */
const partSender = new S3Client({ ...storeSettings, maxAttempts: 1, requestChecksumCalculation: 'WHEN_REQUIRED', expectContinueHeader: false });

export interface UnfinishedObject { storageKey: string; storeUploadId: string }

const placeOf = (object: UnfinishedObject) => ({ Bucket: env.S3_BUCKET, Key: object.storageKey, UploadId: object.storeUploadId });
const isGone = (error: unknown) => ['NoSuchUpload', 'NoSuchKey', 'NotFound'].includes((error as { name?: string }).name ?? '');

/** The type is left open on purpose: it is not known before the content has been read. */
export async function beginObject(storageKey: string): Promise<string> {
  const { UploadId } = await store.send(new CreateMultipartUploadCommand({
    Bucket: env.S3_BUCKET, Key: storageKey, ContentType: 'application/octet-stream',
    ...(env.S3_SSE ? { ServerSideEncryption: env.S3_SSE } : {}),
  }));
  if (!UploadId) throw new Error('The file store did not begin an upload');
  return UploadId;
}

/** `sha256` goes along in the signature, so the store itself refuses other bytes. */
export async function storePart(object: UnfinishedObject, number: number, body: Readable, size: number, sha256: string, stop?: AbortSignal): Promise<void> {
  const command = new UploadPartCommand({ ...placeOf(object), PartNumber: number, Body: body, ContentLength: size });
  command.middlewareStack.add(
    (next) => (args) => {
      (args.request as { headers: Record<string, string> }).headers['x-amz-content-sha256'] = sha256;
      return next(args);
    },
    { step: 'build', name: 'statePartHash' },
  );
  await partSender.send(command, { abortSignal: stop });
}

/** The size of a stored object, or null when there is none. */
export async function storedSize(storageKey: string): Promise<number | null> {
  try {
    return (await store.send(new HeadObjectCommand({ Bucket: env.S3_BUCKET, Key: storageKey }))).ContentLength ?? null;
  } catch (error) {
    if (isGone(error)) return null;
    throw error;
  }
}

/** Joins what the store holds. Whether that is what was sent is checked by whoever reads the object afterwards. */
export async function joinParts(object: UnfinishedObject): Promise<void> {
  const parts: CompletedPart[] = [];
  let after: string | undefined;
  do {
    const page = await store.send(new ListPartsCommand({ ...placeOf(object), PartNumberMarker: after }));
    for (const { PartNumber, ETag } of page.Parts ?? []) parts.push({ PartNumber, ETag });
    after = page.IsTruncated ? page.NextPartNumberMarker : undefined;
  } while (after);
  await announced(object.storageKey, 'WRITE', () => store.send(new CompleteMultipartUploadCommand({ ...placeOf(object), MultipartUpload: { Parts: parts } })));
}

/** Takes the parts of an unfinished object away. Nothing to take away is fine. */
export async function dropParts(object: UnfinishedObject): Promise<void> {
  try {
    await store.send(new AbortMultipartUploadCommand(placeOf(object)));
  } catch (error) {
    if (!isGone(error)) throw error;
  }
}

/** For an upload that did not become evidence. The caller has made sure that no evidence file names this key. */
export async function dropObject(storageKey: string): Promise<void> {
  await announced(storageKey, 'DELETE', () => store.send(new DeleteObjectCommand({ Bucket: env.S3_BUCKET, Key: storageKey })));
}
