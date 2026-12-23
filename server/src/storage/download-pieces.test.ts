/** Reading a stored object piece by piece. The store is an invented web server that knows ranges. */
import { afterAll, beforeEach, describe, expect, it, mock } from 'bun:test';

const PIECE = 8 * 1024 * 1024;
let stored: Buffer = Buffer.alloc(0);
let etag = '"one"';
let ranges: string[] = [];
let afterFirst = () => {};
const refuse = (code: string, status: number) => new Response(`<?xml version="1.0"?><Error><Code>${code}</Code><Message>no</Message></Error>`, { status, headers: { 'content-type': 'application/xml' } });

const store = Bun.serve({
  port: 0,
  hostname: '127.0.0.1',
  fetch(req) {
    if (new URL(req.url).pathname.endsWith('/missing')) return refuse('NoSuchKey', 404);
    const range = req.headers.get('range')!;
    ranges.push(range);
    const [start, end] = range.replace('bytes=', '').split('-').map(Number) as [number, number];
    if (start >= stored.length) return refuse('InvalidRange', 416);
    const wanted = req.headers.get('if-match');
    if (wanted && wanted !== etag) return refuse('PreconditionFailed', 412);
    const last = Math.min(end, stored.length - 1);
    const answer = new Response(new Uint8Array(stored.subarray(start, last + 1)), { status: 206, headers: { etag, 'content-range': `bytes ${start}-${last}/${stored.length}` } });
    afterFirst();
    return answer;
  },
});
mock.module('../env.js', () => ({
  env: { S3_ENDPOINT: `http://127.0.0.1:${store.port}`, S3_REGION: 'us-east-1', S3_FORCE_PATH_STYLE: true, S3_ACCESS_KEY_ID: 'fixture', S3_SECRET_ACCESS_KEY: 'fixture', S3_BUCKET: 'b' },
}));
const { downloadAsBuffer } = await import('./object-store.js');
const failure = (key: string) => downloadAsBuffer(key).then(() => 'read', (error: Error) => error.name);

describe('reading a stored object', () => {
  beforeEach(() => {
    ranges = [];
    etag = '"one"';
    afterFirst = () => {};
  });
  afterAll(() => void store.stop(true));

  it.each([0, 1, PIECE, PIECE + 1, PIECE * 2 + 5])('gives all %d bytes in order', async (size) => {
    stored = Buffer.alloc(size, 'invented bytes ');
    expect((await downloadAsBuffer('k')).equals(stored)).toBe(true);
    expect(ranges).toHaveLength(Math.max(1, Math.ceil(size / PIECE)));
  });

  it('never joins pieces of two different objects', async () => {
    stored = Buffer.alloc(PIECE + 1);
    afterFirst = () => (etag = '"two"');
    expect(await failure('k')).toBe('PreconditionFailed');
  });

  it('says when there is no such object', async () => {
    expect(await failure('missing')).toBe('NoSuchKey');
  });
});
