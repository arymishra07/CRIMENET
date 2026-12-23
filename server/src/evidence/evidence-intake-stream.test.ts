/** Every byte of an upload reaches storage, whatever the file's size. */
import { describe, expect, it, mock } from 'bun:test';
import { createHash } from 'node:crypto';
import { PassThrough, type Readable } from 'node:stream';
import { noCopies, noStore } from '../../test/helpers/working-copies.js';

// The shared test settings name a scanner that is not running; these tests are about storage.
process.env.CLAMAV_HOST = '';

let stored = Buffer.alloc(0);
mock.module('../storage/object-store.js', () => ({
  ...noStore,
  uploadStream: async (key: string, body: Readable) => {
    const chunks: Buffer[] = [];
    for await (const chunk of body) chunks.push(chunk as Buffer);
    stored = Buffer.concat(chunks);
    return key;
  },
}));
mock.module('../lib/db.js', () => ({
  default: {
    $transaction: async (run: (tx: unknown) => unknown) =>
      run({
        evidenceFile: { findUnique: async () => null, create: async ({ data }: { data: unknown }) => data },
        storedCopy: noCopies,
        outboxEvent: { create: async () => ({}) },
      }),
  },
}));

const { ingest } = await import('./evidence-intake.service.js');

/** Delivers the bytes in pieces over several ticks, as a network upload does. */
function arriving(bytes: Buffer, pieceSize = 1024): Readable {
  const stream = new PassThrough();
  let offset = 0;
  const push = () => {
    if (offset >= bytes.length) return void stream.end();
    stream.write(bytes.subarray(offset, offset + pieceSize));
    offset += pieceSize;
    setImmediate(push);
  };
  setImmediate(push);
  return stream;
}

const csv = (size: number) => Buffer.from('a,b\n' + '1,2\n'.repeat(Math.ceil(size / 4))).subarray(0, size);

describe('ingest streaming', () => {
  // Below, at and above the number of bytes read to identify the file.
  for (const size of [10, 4099, 4100, 4101, 50_000]) {
    it(`stores a ${size}-byte file whole and records its fingerprint`, async () => {
      const bytes = csv(size);
      const evidence = await ingest({
        user: { id: 'u1' }, caseId: 'c1', stream: arriving(bytes),
        fileName: 'calls.csv', declaredMime: 'text/csv', origin: 'UPLOAD',
      });
      expect(stored.equals(bytes)).toBe(true);
      expect(Number(evidence.sizeBytes)).toBe(size);
      expect(evidence.sha256Hash).toBe(createHash('sha256').update(bytes).digest('hex'));
    }, 5000);
  }

  // The stream can finish while the type is still being worked out; the upload must not wait for it again.
  for (const size of [4101, 50_000]) {
    it(`stores a ${size}-byte file that had arrived complete before it was read`, async () => {
      const bytes = csv(size);
      const stream = new PassThrough();
      stream.end(bytes);
      const evidence = await ingest({
        user: { id: 'u1' }, caseId: 'c1', stream,
        fileName: 'calls.csv', declaredMime: 'text/csv', origin: 'UPLOAD',
      });
      expect(stored.equals(bytes)).toBe(true);
      expect(Number(evidence.sizeBytes)).toBe(size);
    }, 2000);
  }

  it('accepts a .csv that the browser labels as an Excel sheet', async () => {
    const evidence = await ingest({
      user: { id: 'u1' }, caseId: 'c1', stream: arriving(csv(200)),
      fileName: 'calls.csv', declaredMime: 'application/vnd.ms-excel', origin: 'UPLOAD',
    });
    expect(evidence.detectedMimeType).toBe('text/csv');
  }, 5000);
});
