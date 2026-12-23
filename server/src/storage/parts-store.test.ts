/** The calls that go to the file store for one large object. The store is an invented web server that checks what it gets. */
import { afterAll, beforeEach, describe, expect, it, mock } from 'bun:test';
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';

const sha = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest('hex');
const xml = (body: string, status = 200) => new Response(`<?xml version="1.0" encoding="UTF-8"?>${body}`, { status, headers: { 'content-type': 'application/xml' } });
const parts = new Map<number, string>();
let joined: number[] = [];
let expected: string | null = null;

const store = Bun.serve({
  port: 0,
  hostname: '127.0.0.1',
  async fetch(req) {
    const asked = new URL(req.url).searchParams;
    if (req.method === 'POST' && asked.has('uploads')) return xml('<InitiateMultipartUploadResult><UploadId>u1</UploadId></InitiateMultipartUploadResult>');
    if (asked.get('uploadId') !== 'u1') return xml('<Error><Code>NoSuchUpload</Code><Message>gone</Message></Error>', 404);
    if (req.method === 'PUT') {
      expected = req.headers.get('expect');
      const bytes = await req.bytes();
      if (req.headers.get('x-amz-content-sha256') !== sha(bytes)) return xml('<Error><Code>XAmzContentSHA256Mismatch</Code><Message>other bytes</Message></Error>', 400);
      parts.set(Number(asked.get('partNumber')), sha(bytes));
      return new Response(null, { headers: { etag: '"e"' } });
    }
    if (req.method === 'GET') {
      // Two at a time, as a store does with a long list.
      const after = Number(asked.get('part-number-marker') ?? 0);
      const rest = [...parts.keys()].sort((a, b) => a - b).filter((number) => number > after);
      const page = rest.slice(0, 2);
      return xml(`<ListPartsResult><IsTruncated>${rest.length > 2}</IsTruncated><NextPartNumberMarker>${page.at(-1) ?? 0}</NextPartNumberMarker>${page.map((number) => `<Part><PartNumber>${number}</PartNumber><ETag>"e${number}"</ETag></Part>`).join('')}</ListPartsResult>`);
    }
    if (req.method === 'DELETE') return new Response(null, { status: 204 });
    joined = [...(await req.text()).matchAll(/<PartNumber>(\d+)</g)].map(([, number]) => Number(number));
    return xml('<CompleteMultipartUploadResult><ETag>"whole"</ETag></CompleteMultipartUploadResult>');
  },
});
mock.module('../env.js', () => ({
  env: { S3_ENDPOINT: `http://127.0.0.1:${store.port}`, S3_REGION: 'us-east-1', S3_FORCE_PATH_STYLE: true, S3_ACCESS_KEY_ID: 'fixture', S3_SECRET_ACCESS_KEY: 'fixture', S3_BUCKET: 'b' },
}));
mock.module('../lib/db.js', () => ({ default: { announcedWrite: { create: async () => ({ id: 'n1' }), updateMany: async () => ({ count: 1 }) } } }));
const { beginObject, dropParts, joinParts, storePart } = await import('./parts-store.js');

const object = { storageKey: 'cases/c/evidence/e/original', storeUploadId: 'u1' };
const bytes = Buffer.alloc(100_000, 'invented ');
const flow = () => Readable.from([bytes.subarray(0, 60_000), bytes.subarray(60_000)]);

describe('one object in parts', () => {
  beforeEach(() => parts.clear());
  afterAll(() => void store.stop(true));

  it('sends a part as a stream and lets the store check its SHA-256', async () => {
    expect(await beginObject(object.storageKey)).toBe('u1');
    await storePart(object, 3, flow(), bytes.length, sha(bytes));
    expect(parts.get(3)).toBe(sha(bytes));
    expect(expected).toBeNull();
    const refusal = await storePart(object, 4, flow(), bytes.length, sha('other')).then(() => null, (error: Error) => error.name);
    expect(refusal).toBe('XAmzContentSHA256Mismatch');
    expect(parts.has(4)).toBe(false);
  });

  it('joins every part of a long list in order', async () => {
    for (const number of [5, 1, 4, 2, 3]) parts.set(number, 'x');
    await joinParts(object);
    expect(joined).toEqual([1, 2, 3, 4, 5]);
  });

  it('has nothing to take away twice', async () => {
    await dropParts(object);
    await dropParts({ ...object, storeUploadId: 'ended' });
    const lost = await joinParts({ ...object, storeUploadId: 'ended' }).then(() => null, (error: Error) => error.name);
    expect(lost).toBe('NoSuchUpload');
  });
});
