import { afterAll, beforeAll, beforeEach, describe, expect, mock, test } from 'bun:test';
import { createHash } from 'crypto';
import { Readable } from 'stream';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import type { Server } from 'http';
import { noCopies, noStore, workingCopies } from '../../test/helpers/working-copies.js';
import { AppError } from '../types/app-error.js';

const ORIGINAL = 'the original bytes';
const sha = (algorithm: string, text: string) => createHash(algorithm).update(text).digest('hex');

const world = {
  user: {} as Record<string, string>,
  assigned: false,
  object: ORIGINAL as string | null,
  ledger: 'match' as 'match' | 'other' | 'none' | 'down',
  ledgerTxId: 'anchor-1' as string | null,
  grant: false,
  copies: [] as object[],
};
let audits: Array<{ action: string; metadata?: Record<string, unknown> }> = [];
let reads = 0;
let workingNow: 'MATCH' | 'REPLACED' = 'MATCH';
let rendered = 0;

mock.module('../middleware/require-auth.middleware.js', () => ({
  requireAuth: (_req: Request, _res: Response, next: NextFunction) => next(),
}));
mock.module('../lib/db.js', () => ({
  default: {
    storedCopy: noCopies,
    evidenceFile: {
      findUnique: async (args: { where: { id: string } }) =>
        args.where.id !== 'ev-1'
          ? null
          : {
              id: 'ev-1', caseId: 'case-1', storageKey: 'k', originalFileName: 'a.txt', sizeBytes: 1n,
              scanStatus: 'CLEAN', processingStatus: 'COMPLETED', processingError: null,
              sha256Hash: sha('sha256', ORIGINAL), sha512Hash: sha('sha512', ORIGINAL), ledgerTxId: world.ledgerTxId, artifacts: world.copies,
              case: { classification: 'ROUTINE', policeStation: { name: 'S' } },
            },
    },
    case: { findUnique: async () => ({ id: 'case-1', policeStationId: 'station-1', classification: 'ROUTINE' }) },
    caseAssignment: { findFirst: async () => (world.assigned ? { role: 'INVESTIGATOR' } : null) },
    breakGlassGrant: { findFirst: async () => null },
    accessGrant: { findFirst: async () => (world.grant ? { id: 'g1' } : null) },
  },
}));
mock.module('./copies/working-copy.js', () => ({ ...workingCopies(), compareWorkingCopy: async () => workingNow }));
mock.module('../storage/object-store.js', () => ({
  ...noStore,
  downloadStream: async () => {
    reads++;
    if (world.object === null) throw Object.assign(new Error('gone'), { name: 'NoSuchKey' });
    return Readable.from([Buffer.from(world.object)]);
  },
}));
mock.module('../ledger/ledger-read.js', () => ({
  ledgerRead: async () => {
    if (world.ledger === 'down') throw AppError.serviceUnavailable(503, 'The ledger could not be reached.');
    if (world.ledger === 'none') return null;
    return { payloadHash: sha('sha256', world.ledger === 'match' ? ORIGINAL : 'something else') };
  },
}));
mock.module('../audit/audit.service.js', () => ({
  audit: { record: async (e: { action: string }) => void audits.push(e), recordRead: async () => {} },
  logAuditAction: async (e: { action: string }) => void audits.push(e),
}));
mock.module('../access/access-grant.service.js', () => ({
  resolveEvidenceAccess: async () => ({ allowed: true, via: 'case-assignment' }),
}));
mock.module('../dlp/network-fence.service.js', () => ({ checkNetworkFence: async () => {} }));
mock.module('../dlp/tripwire.service.js', () => ({ checkTripwire: async () => {} }));
mock.module('../dlp/download-budget.service.js', () => ({
  checkBudget: async () => ({ stepUpRequired: false }),
  recordDownload: async () => {},
}));
mock.module('../dlp/watermark.service.js', () => ({
  buildWatermarkText: () => 'w',
  deriveWatermarkId: () => 'watermark-id',
  renderTile: async () => {
    rendered++;
    return Buffer.from('png');
  },
  embedInvisibleWatermark: async (buffer: Buffer) => buffer,
}));
mock.module('../dlp/viewer-token.service.js', () => ({
  consumeViewerToken: async () => ({ evidenceFileId: 'ev-1' }),
  issueViewerToken: async () => ({ tokenId: 'next' }),
}));

const { evidenceRouter } = await import('../routes/evidence.routes.js');
const { errorHandler } = await import('../middleware/error-handler.middleware.js');

let server: Server;
let base: string;

beforeAll(async () => {
  const app = express();
  app.use((req, _res, next) => {
    Object.assign(req, { session: { user: world.user } });
    next();
  });
  app.use('/api/evidence', evidenceRouter);
  app.use(errorHandler);
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/evidence`;
});
afterAll(() => void server.close());

const supervisor = { id: 'u1', role: 'SUPERVISOR', policeStationId: 'station-1' };

beforeEach(() => {
  Object.assign(world, { user: supervisor, assigned: false, object: ORIGINAL, ledger: 'match', ledgerTxId: 'anchor-1', grant: false, copies: [] });
  audits = [];
  reads = 0;
  rendered = 0;
});

async function verify(id = 'ev-1') {
  const res = await fetch(`${base}/${id}/verify`, { method: 'POST' });
  const body = (await res.json()) as { data?: Record<string, unknown>; message?: string };
  return { status: res.status, data: body.data ?? {}, message: body.message };
}

describe('POST /:id/verify authorisation', () => {
  test.each([
    ['an inspector not assigned to the case', { id: 'u2', role: 'INSPECTOR', policeStationId: 'station-1' }],
    ['an administrator, who has no evidence permission', { id: 'u6', role: 'ADMIN' }],
    ['a supervisor of another station', { id: 'u3', role: 'SUPERVISOR', policeStationId: 'station-2' }],
    ['a forensic expert not assigned to the case', { id: 'u4', role: 'FORENSIC_EXPERT', policeStationId: 'station-1' }],
  ])('refuses %s without reading the file', async (_who, user) => {
    world.user = user;
    expect((await verify()).status).toBe(403);
    expect(reads).toBe(0);
  });

  test('allows a forensic expert assigned to the case, and answers 404 for an unknown file', async () => {
    world.user = { id: 'u4', role: 'FORENSIC_EXPERT' };
    world.assigned = true;
    expect((await verify()).status).toBe(200);
    expect((await verify('nope')).status).toBe(404);
  });
});

describe('POST /:id/verify result', () => {
  test('verifies an unaltered file against its hashes and the ledger, and audits the check', async () => {
    const { data } = await verify();
    expect(data).toMatchObject({ verified: true, stored: 'MATCH', ledger: 'MATCH', computedSha256: sha('sha256', ORIGINAL) });
    expect(audits.find((a) => a.action === 'EVIDENCE_VERIFY')?.metadata).toMatchObject({ verified: true });
  });

  test.each([
    ['altered bytes', { object: 'altered' }, { stored: 'MISMATCH', ledger: 'MISMATCH' }],
    ['a missing object', { object: null }, { stored: 'MISSING', computedSha256: null }],
    ['a different ledger fingerprint', { ledger: 'other' as const }, { stored: 'MATCH', ledger: 'MISMATCH' }],
    ['a ledger that is down', { ledger: 'down' as const }, { stored: 'MATCH', ledger: 'NOT_CHECKED' }],
    ['an anchor the ledger no longer has', { ledger: 'none' as const }, { stored: 'MATCH', ledger: 'MISSING' }],
  ])('never reports %s as verified', async (_case, change, expected) => {
    Object.assign(world, change);
    const { status, data } = await verify();
    expect(status).toBe(200);
    expect(data).toMatchObject({ verified: false, ...expected });
  });

  test('says so when the file was never anchored', async () => {
    Object.assign(world, { ledger: 'none', ledgerTxId: null });
    const { data, message } = await verify();
    expect(data).toMatchObject({ verified: true, storedIntact: true, ledgerVerified: false, ledger: 'NOT_ANCHORED' });
    expect(message).toContain('The ledger does not hold it');
  });

  test('reports the stored file and the ledger apart', async () => {
    expect((await verify()).data).toMatchObject({ storedIntact: true, ledgerVerified: true });
    Object.assign(world, { ledger: 'down' });
    expect((await verify()).data).toMatchObject({ verified: false, storedIntact: true, ledgerVerified: false });
    Object.assign(world, { ledger: 'match', object: 'altered' });
    expect((await verify()).data).toMatchObject({ storedIntact: false, ledgerVerified: false });
  });

  test('names the working copy, and compares it only when the stored file is right', async () => {
    expect((await verify()).data).toMatchObject({ stored: 'MATCH', working: 'MATCH' });
    workingNow = 'REPLACED';
    expect((await verify()).data).toMatchObject({ storedIntact: true, verified: true, working: 'REPLACED' });
    Object.assign(world, { object: 'altered' });
    expect((await verify()).data).toMatchObject({ stored: 'MISMATCH', working: 'NOT_CHECKED' });
    workingNow = 'MATCH';
  });

  test('a copy that was changed is named, and does not count against the original', async () => {
    world.copies = [
      { id: 'c1', kind: 'OCR_TEXT', storageKey: 'copy', sha256: sha('sha256', ORIGINAL) },
      { id: 'c2', kind: 'PAGE_IMAGE', storageKey: 'copy', sha256: sha('sha256', 'what it used to be') },
    ];
    expect((await verify()).data).toMatchObject({
      storedIntact: true, ledgerVerified: true,
      copies: [{ id: 'c1', stored: 'MATCH' }, { id: 'c2', kind: 'PAGE_IMAGE', stored: 'MISMATCH' }],
    });
  });
});

describe('other /:id evidence routes', () => {
  test('a page tile is refused once access has been withdrawn', async () => {
    world.user = { id: 'u5', role: 'ANALYST' };
    const tile = () => fetch(`${base}/ev-1/tile/1?token=t`).then((r) => r.status);
    world.assigned = true;
    expect(await tile()).toBe(200);
    world.assigned = false;
    expect(await tile()).toBe(403);
    world.grant = true;
    expect(await tile()).toBe(200);
    expect(rendered).toBe(2);
  });
});
