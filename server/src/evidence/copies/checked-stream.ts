import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';

/** What was read is not what was received. */
export class OtherBytes extends Error {
  constructor() {
    super('These are not the bytes that were received');
  }
}

/** The store itself keeps a checksum, and its client refuses bytes that were changed on the disk. */
export const isOtherBytes = (error: unknown): boolean => error instanceof OtherBytes || (error instanceof Error && error.message.startsWith('Checksum mismatch'));

/** Passes the bytes on and hashes them. It breaks off before the end if they are other ones, so that a copy of them is never completed. */
export function checkedStream(source: Readable, wanted: { sha256: string; sha512: string }): Readable {
  async function* checked() {
    const [sha256, sha512] = [createHash('sha256'), createHash('sha512')];
    for await (const chunk of source) {
      const bytes = Buffer.from(chunk as Uint8Array);
      sha256.update(bytes);
      sha512.update(bytes);
      yield bytes;
    }
    if (sha256.digest('hex') !== wanted.sha256 || sha512.digest('hex') !== wanted.sha512) throw new OtherBytes();
  }
  return Readable.from(checked(), { objectMode: false });
}
