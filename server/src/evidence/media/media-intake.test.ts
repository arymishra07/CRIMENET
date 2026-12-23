/** A recording is taken for what its bytes say, whatever its name or the browser says. */
import { beforeEach, describe, expect, mock, test } from 'bun:test';
import { Readable } from 'node:stream';
import { noCopies, noStore } from '../../../test/helpers/working-copies.js';

let created: Record<string, unknown> | null = null;
let stored: string[] = [];

mock.module('../../storage/object-store.js', () => ({
  ...noStore,
  uploadStream: async (key: string, body: Readable) => {
    stored.push(key);
    for await (const _ of body) void _;
    return key;
  },
}));
mock.module('../../lib/db.js', () => ({
  default: {
    $transaction: async (work: (tx: unknown) => unknown) =>
      work({
        evidenceFile: { findUnique: async () => null, create: async ({ data }: { data: Record<string, unknown> }) => (created = data) },
        storedCopy: noCopies,
        outboxEvent: { create: async () => ({}) },
      }),
  },
}));

const { ingest } = await import('../evidence-intake.service.js');
const { isRecording } = await import('./media-types.js');

const mp4 = (brand: string) => Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from(`ftyp${brand}`), Buffer.alloc(8), Buffer.from('isom'), Buffer.alloc(64)]);
const wav = Buffer.concat([Buffer.from('RIFF'), Buffer.from([90, 0, 0, 0]), Buffer.from('WAVEfmt '), Buffer.alloc(80)]);

const send = (bytes: Buffer, fileName: string, declaredMime: string) =>
  ingest({ user: { id: 'u1' }, caseId: 'c1', stream: Readable.from([bytes]), fileName, declaredMime, origin: 'UPLOAD' });

beforeEach(() => {
  created = null;
  stored = [];
});

describe('uploading a recording', () => {
  test.each([
    ['a video', mp4('isom'), 'clip.mp4', 'video/mp4', 'video/mp4', '.mp4'],
    ['a video with an unhelpful name', mp4('mp42'), 'CH01-20261102', 'application/octet-stream', 'video/mp4', '.mp4'],
    ['a video the browser takes for another kind', mp4('avc1'), 'clip.mov', 'video/quicktime', 'video/mp4', '.mp4'],
    ['a call recording', wav, 'call.wav', 'audio/wav', 'audio/wav', '.wav'],
    ['a call recording under an older type name', wav, 'call.wav', 'audio/x-wav', 'audio/wav', '.wav'],
  ])('accepts %s by its content', async (_what, bytes, name, declared, detected, ending) => {
    await send(bytes, name, declared);
    expect(created).toMatchObject({ detectedMimeType: detected, declaredMimeType: declared, originalFileName: name });
    expect(stored[0]).toEndWith(`/original${ending}`);
    expect(created!.suggestedSourceType).toBeUndefined();
  });

  test.each([
    ['a QuickTime video named .mp4', mp4('qt  '), 'clip.mp4', 'video/mp4', 'video/quicktime', '.mov'],
    ['a phone audio file', mp4('M4A '), 'note.m4a', 'audio/x-m4a', 'audio/mp4', '.m4a'],
    ['an MP3', Buffer.concat([Buffer.from('ID3'), Buffer.from([4, 0, 0, 0, 0, 0, 0]), Buffer.from([0xff, 0xfb, 0x90, 0x64]), Buffer.alloc(200)]), 'a.mp3', 'audio/mpeg', 'audio/mpeg', '.mp3'],
    ['a video that calls itself a PDF', mp4('isom'), 'report.pdf', 'application/pdf', 'video/mp4', '.mp4'],
    ['a PDF that calls itself a video', Buffer.from('%PDF-1.7\n%....\n1 0 obj'), 'clip.mp4', 'video/mp4', 'application/pdf', '.pdf'],
  ])('takes %s for what it is', async (_what, bytes, name, declared, detected, ending) => {
    await send(bytes, name, declared);
    expect(created).toMatchObject({ detectedMimeType: detected, declaredMimeType: declared });
    expect(stored[0]).toEndWith(`/original${ending}`);
  });

  test('a playlist named .mp4 is text and never reaches the reader of recordings', async () => {
    await send(Buffer.from('#EXTM3U\nfile:///etc/passwd\n'), 'clip.mp4', 'video/mp4');
    expect(created).toMatchObject({ detectedMimeType: 'text/plain' });
    expect(isRecording('text/plain')).toBeFalse();
  });
});
