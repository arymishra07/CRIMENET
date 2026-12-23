/** Social media exports arrive as JSON: the upload step must take them and say what they are. */
import { describe, expect, it, mock } from 'bun:test';
import { PassThrough, type Readable } from 'node:stream';
import { noCopies, noStore } from '../../test/helpers/working-copies.js';

// No scanner in this test: the scan itself is covered by evidence-intake-scan.test.ts.
process.env.CLAMAV_HOST = '';

mock.module('../storage/object-store.js', () => ({
  ...noStore,
  uploadStream: async (key: string, body: Readable) => {
    for await (const _ of body) void _;
    return key;
  },
}));
mock.module('../lib/db.js', () => ({
  default: {
    $transaction: async (run: (tx: unknown) => unknown) =>
      run({
        evidenceFile: {
          findUnique: async () => null,
          create: async ({ data }: { data: Record<string, unknown> }) => data,
        },
        storedCopy: noCopies,
        outboxEvent: { create: async () => ({}) },
      }),
  },
}));

const { ingest } = await import('./evidence-intake.service.js');

const streamOf = (buffer: Buffer): Readable => {
  const stream = new PassThrough();
  stream.end(buffer);
  return stream;
};

const upload = (buffer: Buffer, declaredMime: string, fileName = 'posts.json') =>
  ingest({ user: { id: 'u1' }, caseId: 'c1', stream: streamOf(buffer), fileName, declaredMime, origin: 'UPLOAD' });

describe('JSON upload', () => {
  const posts = Buffer.from(JSON.stringify({ posts: [{ author: 'Ravi', text: 'Meet at 9' }] }));

  for (const declaredMime of ['application/json', '', 'application/octet-stream', 'text/json']) {
    it(`accepts a social media export sent as "${declaredMime || 'no type'}" and suggests social media`, async () => {
      const evidence: any = await upload(posts, declaredMime);
      expect(evidence.detectedMimeType).toBe('application/json');
      expect(evidence.suggestedSourceType).toBe('SOCIAL_MEDIA');
      expect(evidence.storageKey).toEndWith('/original.json');
    });
  }

  it('rejects a binary file named .json', async () => {
    const zip = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(60)]);
    await expect(upload(zip, 'application/json')).rejects.toMatchObject({ statusCode: 400 });
  });

  it('reads one with another ending as plain text, so nothing is claimed about its form', async () => {
    const evidence: any = await upload(posts, 'application/octet-stream', 'posts.bin');
    expect(evidence.detectedMimeType).toBe('text/plain');
    expect(evidence.storageKey).toEndWith('/original.txt');
  });
});
