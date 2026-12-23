/** The virus scan: what is sent to the scanner, and what happens when it cannot answer. */
import { afterAll, beforeEach, describe, expect, it, mock } from 'bun:test';
import net from 'node:net';
import { PassThrough, type Readable } from 'node:stream';
import { noCopies, noStore } from '../../test/helpers/working-copies.js';

process.env.CLAMAV_HOST = '127.0.0.1';

const created: Array<Record<string, unknown>> = [];
const queued: unknown[] = [];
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
          create: async ({ data }: { data: Record<string, unknown> }) => (created.push(data), data),
        },
        storedCopy: noCopies,
        outboxEvent: { create: async ({ data }: { data: unknown }) => void queued.push(data) },
      }),
  },
}));

const { ingest } = await import('./evidence-intake.service.js');

/** A stand-in that speaks ClamAV's INSTREAM protocol and remembers what it was given. */
let received = Buffer.alloc(0);
let verdict = 'stream: OK\0';
const scanner = net.createServer((socket) => {
  let buffer = Buffer.alloc(0);
  socket.on('data', (chunk) => {
    buffer = Buffer.concat([buffer, Buffer.from(chunk)]);
    // The stream ends with a frame of length zero.
    if (buffer.length >= 14 && buffer.subarray(-4).equals(Buffer.alloc(4))) {
      received = buffer;
      socket.end(verdict);
    }
  });
});
const listening = await new Promise<boolean>((resolve) => {
  scanner.once('error', () => resolve(false));
  scanner.listen(3310, '127.0.0.1', () => resolve(true));
});
afterAll(() => void scanner.close());

/** The file's bytes, taken back out of the length-prefixed frames. */
function unframe(data: Buffer): { command: string; body: string } {
  const command = data.subarray(0, 10).toString();
  let offset = 10;
  const parts: Buffer[] = [];
  for (;;) {
    const length = data.readUInt32BE(offset);
    if (length === 0) break;
    parts.push(data.subarray(offset + 4, offset + 4 + length));
    offset += 4 + length;
  }
  return { command, body: Buffer.concat(parts).toString() };
}

const upload = () => {
  const stream = new PassThrough();
  stream.end(Buffer.from('a,b\n1,2\n'));
  return ingest({
    user: { id: 'u1' }, caseId: 'c1', stream,
    fileName: 'calls.csv', declaredMime: 'text/csv', origin: 'UPLOAD',
  });
};

describe.skipIf(!listening)('ingest virus scan (needs port 3310 free)', () => {
  beforeEach(() => {
    verdict = 'stream: OK\0';
    created.length = 0;
    queued.length = 0;
  });

  it('sends the command first and then the whole file', async () => {
    const evidence = await upload();
    expect(unframe(received)).toEqual({ command: 'zINSTREAM\0', body: 'a,b\n1,2\n' });
    expect(evidence).toMatchObject({ processingStatus: 'UPLOADED', scanStatus: 'CLEAN', scanEngine: 'clamav' });
    expect(queued).toHaveLength(1);
  }, 5000);

  it('quarantines a file the scanner flags', async () => {
    verdict = 'stream: Sample-Test-Signature FOUND\0';
    const evidence = await upload();
    expect(evidence).toMatchObject({ processingStatus: 'QUARANTINED', scanStatus: 'QUARANTINED' });
    expect(queued).toHaveLength(0);
  }, 5000);

  it('keeps a file the scanner could not check, locked and out of the queue', async () => {
    verdict = 'INSTREAM size limit exceeded. ERROR\0';
    const evidence = await upload();
    expect(evidence).toMatchObject({ scanStatus: 'ERROR', processingStatus: 'UPLOADED' });
    expect(created).toHaveLength(1);
    expect(queued).toHaveLength(0);
  }, 5000);
});
