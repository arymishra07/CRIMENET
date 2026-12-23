/** Hands one part from the request on to the file store, and works out what really passed. */
import { createHash } from 'node:crypto';
import { Transform, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { storePart, type UnfinishedObject } from '../../storage/parts-store.js';
import { AppError } from '../../types/app-error.js';
import { logger } from '../../utils/logger.js';
import { recordingIn } from '../media/media-types.js';

/** How much of a file is read to work out what it really is. */
export const HEAD_BYTES = 4100;

/** What the content is. Throws for anything but a recording that is taken here. */
export function kindOfRecording(head: Buffer): string {
  const kind = recordingIn(head);
  if (!kind) throw AppError.badRequest(400, 'The content of this file is no video or sound recording of a kind that can be read here. Only recordings are sent in parts.');
  return kind;
}

export async function passPart(
  upload: UnfinishedObject & { declaredMimeType: string }, part: { number: number; sha256: string; body: Readable }, size: number,
): Promise<void> {
  const hash = createHash('sha256');
  const head: Buffer[] = [];
  let passed = 0;
  const meter = new Transform({
    transform(chunk: Buffer, _encoding, next) {
      if (part.number === 1 && passed < HEAD_BYTES) head.push(Buffer.from(chunk.subarray(0, HEAD_BYTES - passed)));
      passed += chunk.length;
      hash.update(chunk);
      next(null, chunk);
    },
  });
  let storeProblem: unknown;
  const stop = new AbortController();
  // A sender who hangs up must not leave the store waiting. If the store gives up, the rest of the part is read and
  // dropped, because the sender only listens to the answer after that.
  const sent = pipeline(part.body, meter).catch((error) => (stop.abort(), Promise.reject(error)));
  const stored = storePart(upload, part.number, meter, size, part.sha256, stop.signal).catch((error) => {
    storeProblem = error;
    meter.unpipe();
    meter.resume();
  });
  const cutOff = await sent.then(() => false, () => true);
  await stored;

  if (passed === size && hash.digest('hex') !== part.sha256) {
    throw AppError.badRequest(400, `Part ${part.number} does not match its SHA-256. It was changed on the way; send it again.`);
  }
  if (storeProblem && !stop.signal.aborted) {
    logger.error({ err: storeProblem }, 'The file store did not take a part of a recording');
    throw AppError.serviceUnavailable(503, 'The file store did not take this part. Send it again.');
  }
  if (cutOff || passed !== size) throw AppError.badRequest(400, `Part ${part.number} did not arrive whole. Send it again.`);
  if (part.number === 1) kindOfRecording(Buffer.concat(head));
}
