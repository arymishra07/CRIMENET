/** A file changed on the disk of the store: the store still sends the checksum of the upload, and the client refuses the bytes for it. */
import { afterAll, describe, expect, it, mock } from 'bun:test';
import { createHash } from 'node:crypto';

const crc32 = (text: string) => { const bytes = Buffer.alloc(4); bytes.writeUInt32BE(Bun.hash.crc32(text)); return bytes.toString('base64'); };
const store = Bun.serve({
  port: 0,
  fetch: (request) => {
    const asked = request.headers.get('x-amz-checksum-mode') === 'ENABLED';
    return new Response('changed on the disk', { headers: { 'last-modified': 'Sun, 20 Dec 2026 10:00:00 GMT', ...(asked ? { 'x-amz-checksum-crc32': crc32('as it was uploaded') } : {}) } });
  },
});
afterAll(() => store.stop(true));
const real = await import('../env.js');
mock.module('../env.js', () => ({ ...real, env: { ...real.env, S3_ENDPOINT: `http://127.0.0.1:${store.port}`, S3_FORCE_PATH_STYLE: true } }));
mock.module('../ledger/ledger-read.js', () => ({ ledgerRead: async () => ({ payloadHash: hash('sha256', 'as it was uploaded') }) }));

// Stored before copies were recorded: there is no row about a place.
mock.module('../lib/db.js', () => ({ default: { storedCopy: { findMany: async () => [], updateMany: async () => ({ count: 0 }), count: async () => 0, createMany: async () => ({ count: 1 }) } } }));

const { hashStoredFile } = await import('./store-reader.js');
const { checkIntegrity } = await import('../evidence/evidence-integrity.service.js');
const hash = (kind: string, text: string) => createHash(kind).update(text).digest('hex');

describe('a stored file whose bytes no longer fit the checksum of the store', () => {
  it('is read as it is now, and not given up as an error', async () => {
    expect(await hashStoredFile('cases/c1/e1/original.txt')).toEqual({
      state: 'READ', sha256: hash('sha256', 'changed on the disk'), sha512: hash('sha512', 'changed on the disk'), size: 19n, changedAt: new Date('2026-12-20T10:00:00Z'),
    });
  });

  it('is called changed when an officer asks, and not "could not be checked"', async () => {
    const result = await checkIntegrity({ id: 'e1', storageKey: 'cases/c1/e1/original.txt', sizeBytes: 18n, sha256Hash: hash('sha256', 'as it was uploaded'), sha512Hash: hash('sha512', 'as it was uploaded'), ledgerTxId: '1' });
    expect(result).toMatchObject({ stored: 'MISMATCH', storedIntact: false, computedSha256: hash('sha256', 'changed on the disk') });
  });
});
