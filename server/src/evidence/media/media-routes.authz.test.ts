/** Who may see a recording, correct its clock, look for a picture in it, and decide a link. */
import { afterAll, beforeAll, beforeEach, describe, expect, mock, test } from 'bun:test';
import type { NextFunction, Request, Response } from 'express';
import type { TestServer } from '../../../test/helpers/http.js';
import { workingCopies } from '../../../test/helpers/working-copies.js';

const world = { user: {} as Record<string, string>, assigned: false, grant: false, scan: 'CLEAN', mime: 'video/mp4', overview: true };
let writes: Array<{ table: string; data: any }> = [];
let views: any[] = [];
let tokens: string[] = [];

mock.module('../../middleware/require-auth.middleware.js', () => ({
  requireAuth: (req: Request, _res: Response, next: NextFunction) => {
    Object.assign(req, { session: { user: { name: 'Asha Rao', email: 'a@b.test', ...world.user }, session: { id: 'session-1' } } });
    next();
  },
}));
const report = {
  tool: 'FFmpeg', toolVersion: '8.1.4', container: 'mp4', duration: '2.0', audio: 'ABSENT', problems: [],
  clocks: [{ place: 'file', field: 'creation_time', value: '2026-11-02T14:33:21', zone: null }],
  tracks: [{ index: 0, kind: 'video', codec: 'h264', timeBase: '1/1000', startPts: 0, durationPts: 2000 }],
};
const stored: any[] = [];
mock.module('../../lib/db.js', () => ({
  default: {
    evidenceFile: {
      findUnique: async ({ where }: any) =>
        where.id !== 'ev-1' ? null : {
          id: 'ev-1', caseId: 'case-1', storageKey: 'k.mp4', sha256Hash: 'a'.repeat(64), detectedMimeType: world.mime,
          scanStatus: world.scan, processingStatus: 'COMPLETED', processingError: null, sourceType: null, firStanding: 'NO_TEXT',
          case: { classification: 'ROUTINE', policeStation: { name: 'S' } },
        },
      findMany: async () => [],
    },
    case: { findUnique: async () => ({ id: 'case-1', policeStationId: 'station-1', classification: 'ROUTINE' }) },
    caseAssignment: { findFirst: async () => (world.assigned ? { role: 'INVESTIGATOR' } : null) },
    breakGlassGrant: { findFirst: async () => null },
    accessGrant: { findFirst: async () => (world.grant ? { id: 'g1' } : null) },
    user: { findMany: async () => [{ id: 'u1', name: 'Asha Rao' }] },
    mediaReading: { findFirst: async () => ({ createdAt: new Date(0), readerVersion: 'v', report, _count: { frames: 4 } }) },
    evidenceArtifact: {
      findFirst: async () => (world.overview ? { storageKey: 'artifacts/ev-1/o', sha256: 'b'.repeat(64), params: { pts: [0, 1500], method: 'EVERY_SECOND', partly: false } } : null),
    },
    evidenceStageLog: { findFirst: async () => null },
    mediaClockCorrection: {
      findMany: async () => stored,
      create: async ({ data }: any) => (writes.push({ table: 'correction', data }), { id: 'cc-1' }),
    },
    mediaFrameLink: {
      findUnique: async ({ where }: any) => (where.id === 'link-1' ? { caseId: 'case-1' } : null),
      findUniqueOrThrow: async () => ({
        picture: { id: 'shot', detectedMimeType: 'image/png', processingStatus: 'COMPLETED', sourceType: null, firStanding: 'NO_TEXT' },
        video: { id: 'ev-1', detectedMimeType: 'video/mp4', processingStatus: 'COMPLETED', sourceType: null, firStanding: null },
      }),
      findMany: async () => [{
        id: 'link-1', picture: { id: 'shot', originalFileName: 'shot.png' }, video: { id: 'ev-1', originalFileName: 'clip.mp4' }, reading: { report },
        pts: 1500n, firstPts: 1000n, lastPts: 1500n, distance: 3, matchingFrames: 2, reviews: [],
      }],
    },
    mediaLinkReview: { create: async ({ data }: any) => void writes.push({ table: 'review', data }) },
  },
}));
const audits: any[] = [];
const record = async (entry: unknown) => void audits.push(entry);
mock.module('../../audit/audit.service.js', () => ({ audit: { record, recordRead: record }, logAuditAction: record }));
mock.module('../../dlp/viewer-token.service.js', () => ({
  consumeViewerToken: async ({ tokenId }: { tokenId: string }) => (tokens.push(tokenId), { evidenceFileId: tokenId === 'other' ? 'ev-2' : 'ev-1' }),
  issueViewerToken: async () => ({ tokenId: 'next' }),
}));
mock.module('../../dlp/watermark.service.js', () => ({
  buildWatermarkText: ({ userName }: { userName: string }) => `mark of ${userName}`,
  renderTile: async (opts: object) => (views.push(opts), Buffer.from('overview')),
}));
mock.module('../copies/working-copy.js', () => workingCopies());
mock.module('./media-service.client.js', () => ({
  viewMoment: async ({ storageKey }: { storageKey: string }, moment: object, mark: string) => {
    views.push({ storageKey, moment, mark });
    return { image: Buffer.from('frame'), pts: '1500', seconds: '1.5', previous: '1000', next: null };
  },
  askForPlayingCopy: async () => {},
  fingerprintPicture: async () => ({ sha256: 'a'.repeat(64), hash: 'b'.repeat(64), detail: 15 }),
}));

const { mediaRouter } = await import('../../routes/media.routes.js');
const { serve } = await import('../../../test/helpers/http.js');
let server: TestServer;
beforeAll(() => void (server = serve([['/api/evidence', mediaRouter]])));
afterAll(() => server.close());

const officer = { id: 'u1', role: 'INSPECTOR', policeStationId: 'station-1' };
beforeEach(() => {
  Object.assign(world, { user: officer, assigned: true, grant: false, scan: 'CLEAN', mime: 'video/mp4', overview: true });
  writes = [];
  views = [];
  tokens = [];
  stored.length = 0;
});

const call = async (method: string, path: string, body?: object) => {
  const res = await fetch(`${server.url}/api/evidence${path}`, {
    method, headers: { 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const isPicture = res.headers.get('content-type')?.includes('image');
  return { status: res.status, headers: res.headers, body: isPicture ? await res.text() : ((await res.json()) as any) };
};
const correction = { startsAt: '2026-11-02T14:33:21+05:30', source: 'Seizure memo 12, clock compared', reason: 'The recorder was 7 minutes fast' };
const decision = { decision: 'CONFIRMED', reason: 'Same number plate and same shadow' };
// Three values in every row: bun takes a missing last one for a done callback.
const all: Array<[string, string, object | undefined]> = [
  ['GET', '/ev-1/media', undefined],
  ['GET', '/ev-1/media/view?token=t&at=1.5', undefined],
  ['POST', '/ev-1/media/clock-corrections', correction],
  ['POST', '/ev-1/media/frame-candidates', {}],
  ['POST', '/media-links/link-1/review', decision],
];

describe('access to recordings', () => {
  test.each(all)('%s %s is refused to an officer who is not on the case', async (method, path, body) => {
    for (const user of [
      officer, { id: 'u3', role: 'SUPERVISOR', policeStationId: 'station-2' }, { id: 'u6', role: 'ADMIN' }, { id: 'u7', role: 'AUDIT_LOGGER' },
    ]) {
      Object.assign(world, { user, assigned: false });
      expect((await call(method, path, body)).status).toBe(403);
    }
    expect([writes, views]).toEqual([[], []]);
  });

  test.each(all)('%s %s works for an officer on the case', async (method, path, body) => {
    if (path.includes('frame-candidates')) world.mime = 'image/png';
    expect((await call(method, path, body)).status).toBeLessThan(300);
  });

  test.each(all.slice(2))('%s %s is not for someone who may only read', async (method, path, body) => {
    world.user = { id: 'u4', role: 'FORENSIC_EXPERT' };
    expect((await call(method, path, body)).status).toBe(403);
    expect(writes).toEqual([]);
  });

  test('a file or link nobody knows is not found', async () => {
    expect((await call('GET', '/nope/media')).status).toBe(404);
    expect((await call('POST', '/media-links/nope/review', decision)).status).toBe(404);
    expect(writes).toEqual([]);
  });

  test('a grant for one file opens its pictures, not what was read from it', async () => {
    Object.assign(world, { assigned: false, grant: true });
    expect((await call('GET', '/ev-1/media/view?token=t&at=1')).status).toBe(200);
    expect((await call('GET', '/ev-1/media')).status).toBe(403);
  });
});

describe('one moment of a recording', () => {
  test('is a marked picture that names its frame', async () => {
    const answer = await call('GET', '/ev-1/media/view?token=t&at=1.7');
    expect(answer.body).toBe('frame');
    expect(views).toEqual([{ storageKey: 'working/ev-1/copy', moment: { at: 1.7 }, mark: 'mark of Asha Rao' }]);
    expect(['seconds', 'pts', 'previous', 'next'].map((name) => answer.headers.get(`x-media-${name}`))).toEqual(['1.5', '1500', '1000', null]);
    expect(answer.headers.get('cache-control')).toContain('no-store');
  });

  test('without a moment it is the stored overview, marked as well', async () => {
    expect((await call('GET', '/ev-1/media/view?token=t')).body).toBe('overview');
    expect(views[0]).toMatchObject({ storageKey: 'artifacts/ev-1/o', watermarkText: 'mark of Asha Rao' });
    world.overview = false;
    expect((await call('GET', '/ev-1/media/view?token=t')).status).toBe(404);
  });

  test.each(['at=-1', 'at=abc', 'at=1&pts=2', 'pts=1.5', 'at=1e9'])('refuses %s before a token is spent', async (query) => {
    expect((await call('GET', `/ev-1/media/view?token=t&${query}`)).status).toBe(400);
    expect(tokens).toEqual([]);
  });

  test('needs a token of this file, and a file that passed the virus scan', async () => {
    expect((await call('GET', '/ev-1/media/view?at=1')).status).toBe(400);
    expect((await call('GET', '/ev-1/media/view?token=other&at=1')).status).toBe(403);
    world.scan = 'QUARANTINED';
    expect((await call('GET', '/ev-1/media/view?token=t&at=1')).status).toBe(409);
    expect(views).toEqual([]);
  });
});

describe('the clock of a recording', () => {
  test('a correction is stored in UTC beside what the officer wrote, and changes no reading', async () => {
    expect((await call('POST', '/ev-1/media/clock-corrections', correction)).status).toBe(201);
    expect(writes).toEqual([{
      table: 'correction',
      data: {
        evidenceFileId: 'ev-1', caseId: 'case-1', createdById: 'u1', startsAt: new Date('2026-11-02T09:03:21Z'), enteredAs: '2026-11-02T14:33:21+05:30',
        source: correction.source, reason: correction.reason,
      },
    }]);
  });

  test.each([
    ['a time without a zone', { ...correction, startsAt: '2026-11-02T14:33:21' }],
    ['no reason', { ...correction, reason: '  ' }],
    ['no source', { startsAt: correction.startsAt, reason: correction.reason }],
    ['a start in the future', { ...correction, startsAt: '2999-01-01T00:00:00Z' }],
  ])('refuses %s', async (_what, body) => {
    expect((await call('POST', '/ev-1/media/clock-corrections', body)).status).toBe(400);
    expect(writes).toEqual([]);
  });

  test('a PDF has no clock to correct', async () => {
    world.mime = 'application/pdf';
    expect((await call('POST', '/ev-1/media/clock-corrections', correction)).status).toBe(400);
  });

  test('is shown raw, with its zone unknown, next to the correction', async () => {
    stored.push({ id: 'cc-1', startsAt: new Date('2026-11-02T09:03:21Z'), enteredAs: correction.startsAt, source: 's', reason: 'r', createdById: 'u1', createdAt: new Date(0) });
    const { data } = (await call('GET', '/ev-1/media')).body;
    expect(data.reading.report.clocks).toEqual([{ place: 'file', field: 'creation_time', value: '2026-11-02T14:33:21', zone: null }]);
    expect(data.corrections[0]).toMatchObject({ startsAt: '2026-11-02T09:03:21.000Z', by: { id: 'u1', name: 'Asha Rao' } });
    expect(data.overview.moments).toEqual([{ pts: '0', seconds: 0 }, { pts: '1500', seconds: 1.5 }]);
  });
});

describe('a link between a picture and a frame', () => {
  test('is a candidate until somebody decides', async () => {
    const { data } = (await call('GET', '/ev-1/media')).body;
    expect(data.links[0]).toMatchObject({ state: 'CANDIDATE', seconds: 1.5, firstSeconds: 1, distance: 3, reviews: [] });
  });

  test('is decided with a reason, by a named officer', async () => {
    expect((await call('POST', '/media-links/link-1/review', { decision: 'CONFIRMED' })).status).toBe(400);
    expect((await call('POST', '/media-links/link-1/review', { decision: 'GENUINE', reason: decision.reason })).status).toBe(400);
    expect(writes).toEqual([]);
    expect((await call('POST', '/media-links/link-1/review', decision)).status).toBe(201);
    expect(writes).toEqual([{ table: 'review', data: { linkId: 'link-1', reviewedById: 'u1', ...decision } }]);
  });
});
