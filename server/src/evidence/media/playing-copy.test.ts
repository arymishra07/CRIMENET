/** The copy that plays: made once, marked as made from the original, whole or not at all, and only for officers of the case. */
import { afterAll, beforeAll, beforeEach, describe, expect, mock, test } from 'bun:test';
import { createHash } from 'node:crypto';
import type { NextFunction, Request, Response as Answer } from 'express';
import { inMemory } from '../../../test/helpers/file-store.js';
import type { TestServer } from '../../../test/helpers/http.js';
import { workingCopies } from '../../../test/helpers/working-copies.js';

const SHA = 'a'.repeat(64);
const bytes = Buffer.from(Array.from({ length: 1000 }, (_, i) => i % 251));
const own = createHash('sha256').update(bytes).digest('hex');
const world = { user: {} as Record<string, unknown>, assigned: true, grant: false, scan: 'CLEAN', on: true };
let headers: Record<string, string> = {};
let status = 200;
let asked: string[] = [];
let rows: any[] = [];
let stages: any[] = [];
let anchored: any[] = [];
const store = inMemory();

mock.module('../../env.js', () => ({
  env: { DOCUMENT_ANALYSIS_SERVICE_URL: 'http://docs.test', INTERNAL_SERVICE_KEY: 'k', get MEDIA_PLAYING_COPY() { return world.on; } },
}));
mock.module('../../middleware/require-auth.middleware.js', () => ({
  requireAuth: (req: Request, _res: Answer, next: NextFunction) => (Object.assign(req, { session: { user: world.user, session: { id: 's' } } }), next()),
}));
mock.module('../../utils/fetch.js', () => ({
  safeFetch: async (url: string) => {
    asked.push(url);
    return status === 200 ? new Response(bytes, { headers }) : Response.json({ detail: 'This recording is too long for a copy that plays in a browser.' }, { status });
  },
}));
mock.module('../../storage/object-store.js', () => store.objects);
mock.module('../../ledger/ledger-client.service.js', () => ({ anchorOnLedger: async (entry: unknown) => void anchored.push(entry) }));
mock.module('../copies/working-copy.js', () => ({
  ...workingCopies(),
  withRecording: async (id: string, use: (copy: object) => Promise<unknown>) => use({ storageKey: `working/${id}/copy.avi`, sha256: SHA }),
}));
const audits: any[] = [];
const record = async (entry: unknown) => void audits.push(entry);
mock.module('../../audit/audit.service.js', () => ({ audit: { record, recordRead: record }, logAuditAction: record }));
mock.module('../../lib/db.js', () => ({
  default: {
    announcedWrite: { create: async () => ({ id: 'w' }), updateMany: async () => ({ count: 1 }) },
    evidenceFile: {
      findUnique: async ({ where }: any) => (where.id === 'ev-1' ? { id: 'ev-1', caseId: 'case-1', sha256Hash: SHA, sizeBytes: 5000n, detectedMimeType: 'video/x-msvideo', scanStatus: world.scan } : null),
    },
    case: { findUnique: async () => ({ id: 'case-1', policeStationId: 'station-1', classification: 'ROUTINE' }) },
    caseAssignment: { findFirst: async () => (world.assigned ? { role: 'INVESTIGATOR' } : null) },
    breakGlassGrant: { findFirst: async () => null },
    accessGrant: { findFirst: async () => (world.grant ? { id: 'g1' } : null) },
    evidenceArtifact: {
      findUnique: async ({ where }: any) => rows.find((row) => row.storageKey === where.storageKey) ?? null,
      findFirst: async ({ where }: any) => rows.find((row) => row.kind === where.kind) ?? null,
      create: async ({ data }: any) => (rows.push(data), { id: 'art-1', ...data }),
    },
    evidenceStageLog: { findFirst: async () => stages.at(-1) ?? null },
  },
}));

const { makePlayingCopyStep, playingCopyOf } = await import('./playing-copy.js');
const { mediaRouter } = await import('../../routes/media.routes.js');
const { serve } = await import('../../../test/helpers/http.js');
let server: TestServer;
beforeAll(() => void (server = serve([['/api/evidence', mediaRouter]])));
afterAll(() => server.close());

beforeEach(() => {
  Object.assign(world, { user: { id: 'u1', role: 'INSPECTOR', policeStationId: 'station-1' }, assigned: true, grant: false, scan: 'CLEAN', on: true });
  headers = {
    'content-type': 'video/webm', 'content-length': '1000', 'x-copy-sha256': own, 'x-copy-how': 'REDUCED', 'x-copy-tool': 'FFmpeg 8.1.4', 'x-media-sha256': SHA,
  };
  status = 200;
  [asked, rows, stages, anchored] = [[], [], [], []];
  audits.length = 0;
  store.files.clear();
});
const play = (range?: string, id = 'ev-1') => fetch(`${server.url}/api/evidence/${id}/media/playing-copy`, range ? { headers: { range } } : {});

describe('making the copy', () => {
  test('it is kept beside the original, marked as made from it, with a fingerprint of its own in the ledger', async () => {
    await makePlayingCopyStep('ev-1');
    const key = `artifacts/ev-1/PLAYING_COPY_${own.slice(0, 8)}`;
    expect(store.files.get(key)?.bytes.equals(bytes)).toBe(true);
    expect(rows).toMatchObject([{ kind: 'PLAYING_COPY', storageKey: key, sha256: own, params: { madeFrom: SHA, how: 'REDUCED', mimeType: 'video/webm', sizeBytes: 1000 } }]);
    expect(anchored).toMatchObject([{ type: 'ARTIFACT_HASH', payloadHash: own }]);
    expect(await playingCopyOf('ev-1')).toEqual({ state: 'READY', reason: null, mimeType: 'video/webm', how: 'REDUCED', sha256: own });
  });

  test('a second run makes no second copy', async () => {
    await makePlayingCopyStep('ev-1');
    await makePlayingCopyStep('ev-1');
    expect([asked.length, rows.length]).toEqual([1, 1]);
  });

  test.each([['x-copy-sha256', 'b'.repeat(64)], ['content-length', '999'], ['content-length', '1001']])('a copy that is not what was announced (%s) is not kept', async (name, value) => {
    headers[name] = value;
    await expect(makePlayingCopyStep('ev-1')).rejects.toThrow('did not arrive whole');
    expect([rows, anchored, store.files.size]).toEqual([[], [], 0]);
  });

  test('an answer about another recording is refused', async () => {
    headers['x-media-sha256'] = 'c'.repeat(64);
    await expect(makePlayingCopyStep('ev-1')).rejects.toThrow('not the bytes that were received');
    expect(rows).toEqual([]);
  });

  test('the reason of the reader is passed on, and shown until there is a copy', async () => {
    status = 413;
    await expect(makePlayingCopyStep('ev-1')).rejects.toThrow('too long for a copy');
    stages.push({ status: 'ERROR', error: 'This recording is too long for a copy that plays in a browser.' });
    expect(await playingCopyOf('ev-1')).toMatchObject({ state: 'FAILED', reason: expect.stringContaining('too long') });
  });
});

describe('playing it', () => {
  test('a player gets the part it asks for', async () => {
    await makePlayingCopyStep('ev-1');
    const whole = await play();
    expect([whole.status, whole.headers.get('accept-ranges'), whole.headers.get('content-type')]).toEqual([200, 'bytes', 'video/webm']);
    expect(Buffer.from(await whole.arrayBuffer()).equals(bytes)).toBe(true);
    for (const [range, start, end] of [['bytes=0-', 0, 999], ['bytes=100-199', 100, 199], ['bytes=-10', 990, 999], ['bytes=990-5000', 990, 999]] as const) {
      const part = await play(range);
      expect([part.status, part.headers.get('content-range')]).toEqual([206, `bytes ${start}-${end}/1000`]);
      expect(Buffer.from(await part.arrayBuffer()).equals(bytes.subarray(start, end + 1))).toBe(true);
    }
    const beyond = await play('bytes=1000-');
    expect([beyond.status, beyond.headers.get('content-range')]).toEqual([416, 'bytes */1000']);
    expect((await play('nonsense')).status).toBe(200);
  });

  test('every request stands in the audit log with its case', async () => {
    await makePlayingCopyStep('ev-1');
    await (await play('bytes=0-')).arrayBuffer();
    await Bun.sleep(20);
    expect(audits).toMatchObject([{ action: 'EVIDENCE_VIEW_TILE', resourceId: 'ev-1', caseId: 'case-1', outcome: 'SUCCESS' }]);
  });

  test('it is refused to others, to a grant for one file, and while the file is locked', async () => {
    await makePlayingCopyStep('ev-1');
    world.assigned = false;
    expect((await play()).status).toBe(403);
    world.grant = true;
    expect((await play()).status).toBe(403);
    Object.assign(world, { assigned: true, scan: 'QUARANTINED' });
    expect((await play()).status).toBe(409);
  });

  test('without a copy the answer says why', async () => {
    expect(await (await play()).json()).toMatchObject({ message: 'No copy that plays has been made of this recording yet.' });
    await makePlayingCopyStep('ev-1');
    world.on = false;
    const off = await play();
    expect([off.status, (await off.json() as any).message]).toEqual([404, 'Playing recordings is switched off on this server. Open the recording by its moments.']);
    expect(await playingCopyOf('ev-1')).toMatchObject({ state: 'SWITCHED_OFF' });
  });
});
