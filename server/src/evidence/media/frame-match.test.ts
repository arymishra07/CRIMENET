/** Which frames count as looking like a picture, and what a search in the videos of a case leaves behind. */
import { beforeEach, describe, expect, mock, test } from 'bun:test';
import { workingCopies } from '../../../test/helpers/working-copies.js';
import type { ComparedFrame } from './frame-match.js';

const bits = (changed = 0) => {
  const digits = '9c3f'.repeat(16).split('');
  for (let i = 0; i < changed; i++) digits[i] = (parseInt(digits[i]!, 16) ^ 1).toString(16);
  return digits.join('');
};
const OTHER = '5a0e'.repeat(16);
const frame = (pts: number, hash: string, detail = 14): ComparedFrame => ({ pts: BigInt(pts), hash, detail });

let picture: Record<string, unknown>;
let asked = { sha256: 'a'.repeat(64), hash: bits(), detail: 14 };
let videos: Array<Record<string, unknown>> = [];
let frames: Record<string, ComparedFrame[]> = {};
let links: Array<Record<string, unknown>> = [];

mock.module('../../env.js', () => ({ env: { ALLOW_UNSCANNED_FILES: false } }));
mock.module('../copies/working-copy.js', () => workingCopies());
mock.module('./media-service.client.js', () => ({ fingerprintPicture: async () => asked }));
mock.module('../../lib/db.js', () => ({
  default: {
    evidenceFile: {
      findUnique: async () => picture,
      findMany: async ({ where }: { where: { caseId: string } }) => (where.caseId === 'case-1' ? videos : []),
    },
    mediaFrame: { findMany: async ({ where }: { where: { readingId: string } }) => frames[where.readingId] ?? [] },
    mediaFrameLink: {
      createMany: async ({ data, skipDuplicates }: { data: typeof links; skipDuplicates: boolean }) => {
        for (const row of data) if (!skipDuplicates || !links.some((l) => l.pictureId === row.pictureId && l.videoId === row.videoId)) links.push(row);
      },
    },
  },
}));

const { closestFrame, difference, findFrameCandidates } = await import('./frame-match.js');

const clean = { scanStatus: 'CLEAN', processingStatus: 'COMPLETED', processingError: null };
const video = (id: string, more = {}) => ({ id, originalFileName: `${id}.mp4`, ...clean, mediaReadings: [{ id: `r-${id}` }], ...more });

beforeEach(() => {
  picture = { id: 'shot', caseId: 'case-1', storageKey: 'k', sha256Hash: 'a'.repeat(64), detectedMimeType: 'image/png', sourceType: null, firStanding: 'NO_TEXT', ...clean };
  asked = { sha256: 'a'.repeat(64), hash: bits(), detail: 14 };
  videos = [];
  frames = {};
  links = [];
});

describe('comparing a picture with frames', () => {
  test('counts the bits that differ', () => {
    expect(difference(bits(), bits())).toBe(0);
    expect(difference(bits(), bits(7))).toBe(7);
    expect(difference('0'.repeat(64), 'f'.repeat(64))).toBe(256);
  });

  test('takes the closest frame, and tells how long the scene stays alike', () => {
    const match = closestFrame({ hash: bits(), detail: 14 }, [frame(0, OTHER), frame(500, bits(9)), frame(900, bits(3)), frame(4000, bits(20)), frame(5000, OTHER)]);
    expect(match).toEqual({ pts: 900n, distance: 3, matchingFrames: 3, firstPts: 500n, lastPts: 4000n });
  });

  test('a logo on a plain card is no candidate, on either side', () => {
    expect(closestFrame({ hash: bits(), detail: 8 }, [frame(0, bits())])).toBeNull();
    expect(closestFrame({ hash: bits(), detail: 14 }, [frame(0, bits(), 8)])).toBeNull();
  });
});

describe('looking for a picture in the videos of its case', () => {
  test('two copies of one clip give two candidates, each only once', async () => {
    videos = [video('clip'), video('forwarded'), video('unrelated')];
    frames = { 'r-clip': [frame(900, bits(2))], 'r-forwarded': [frame(880, bits(12))], 'r-unrelated': [frame(0, OTHER)] };
    expect(await findFrameCandidates('shot', 'u1')).toEqual({ comparable: true, comparedVideos: 3, comparedFrames: 3, notCompared: [], found: 2 });
    await findFrameCandidates('shot', 'u2');
    expect(links.map((link) => [link.videoId, link.pts, link.caseId, link.createdById])).toEqual([
      ['clip', 900n, 'case-1', 'u1'], ['forwarded', 880n, 'case-1', 'u1'],
    ]);
    // Nothing on a candidate says that it was accepted.
    expect(Object.keys(links[0]!)).not.toContain('state');
  });

  test('a plain picture is not compared, and that is said', async () => {
    videos = [video('clip')];
    frames = { 'r-clip': [frame(0, bits())] };
    asked.detail = 4;
    expect(await findFrameCandidates('shot', 'u1')).toMatchObject({ comparable: false, comparedVideos: 0, found: 0 });
    expect(links).toEqual([]);
  });

  test('names the videos about which nothing is known', async () => {
    videos = [video('unread', { mediaReadings: [] }), video('flagged', { scanStatus: 'QUARANTINED' }), video('empty')];
    frames = { 'r-flagged': [frame(0, bits())] };
    const result = await findFrameCandidates('shot', 'u1');
    expect(result.notCompared.map((v) => v.id)).toEqual(['unread', 'flagged', 'empty']);
    expect(result).toMatchObject({ comparedVideos: 0, found: 0 });
  });

  test('refuses a file that is no picture, and one that has not passed the virus scan', async () => {
    picture.detectedMimeType = 'application/pdf';
    await expect(findFrameCandidates('shot', 'u1')).rejects.toMatchObject({ statusCode: 400 });
    Object.assign(picture, { detectedMimeType: 'image/png', scanStatus: 'QUARANTINED' });
    await expect(findFrameCandidates('shot', 'u1')).rejects.toMatchObject({ statusCode: 409 });
  });
});
