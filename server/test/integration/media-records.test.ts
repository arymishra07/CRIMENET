/** Needs a Postgres with the migrations applied: set PGVECTOR_TEST_URL. Its own rows are removed at the end. */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../src/generated/prisma/client.js';

const url = Bun.env.PGVECTOR_TEST_URL;

if (!url) {
  describe.skip('Records of recordings (set PGVECTOR_TEST_URL)', () => {
    it('runs against a real Postgres', () => {});
  });
} else {
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
  const tag = `media-${Date.now()}`;
  const day = new Date('2026-01-01T00:00:00Z');
  const cases: string[] = [];

  const addFile = (id: string, caseId: string, mime: string) =>
    db.evidenceFile.create({
      data: {
        id: `${tag}-${id}`, caseId, originalFileName: id, declaredMimeType: mime, detectedMimeType: mime, sizeBytes: 1,
        sha256Hash: `${tag}-${id}`, sha512Hash: id, storageKey: `${tag}-${id}`, scanStatus: 'CLEAN',
      },
    });
  const link = (pictureId: string, caseId = cases[0]!) => ({
    caseId, pictureId: `${tag}-${pictureId}`, videoId: `${tag}-video`, readingId: `${tag}-reading`, pts: 0n, distance: 1, matchingFrames: 1,
    firstPts: 0n, lastPts: 0n, createdById: 'u1',
  });

  beforeAll(async () => {
    const station = await db.policeStation.create({ data: { name: tag, code: tag, district: 'd', state: 's' } });
    for (const number of ['1', '2']) {
      const made = await db.case.create({
        data: { firNumber: `${tag}-${number}`, firYear: 2026, policeStationId: station.id, offenseType: 'THEFT', narrative: 'scenario', occurredAt: day, registeredAt: day },
      });
      cases.push(made.id);
    }
    await addFile('video', cases[0]!, 'video/mp4');
    await addFile('shot', cases[0]!, 'image/png');
    await addFile('elsewhere', cases[1]!, 'image/png');
    await db.mediaReading.create({ data: { id: `${tag}-reading`, caseId: cases[0]!, evidenceFileId: `${tag}-video`, readerVersion: 'v1', report: {} } });
  });
  afterAll(async () => {
    const mine = { caseId: { in: cases } };
    await db.mediaLinkReview.deleteMany({ where: { link: mine } });
    await db.mediaFrameLink.deleteMany({ where: mine });
    await db.mediaClockCorrection.deleteMany({ where: mine });
    await db.mediaReading.deleteMany({ where: mine });
    await db.evidenceFile.deleteMany({ where: mine });
    await db.case.deleteMany({ where: { id: { in: cases } } });
    await db.policeStation.deleteMany({ where: { code: tag } });
    await db.$disconnect();
  });
  // Names the rule that must refuse. Not `.rejects`: with a Prisma query it can wait for ever in Bun.
  const refused = async (work: () => Promise<unknown>, rule: string) => {
    const answer = await work().then(() => 'accepted', (error: unknown) => String(error));
    expect(answer).toContain(rule);
  };

  describe('Records of recordings on Postgres', () => {
    it('link two files of one case, once, and never across cases', async () => {
      await db.mediaFrameLink.createMany({ data: [link('shot')], skipDuplicates: true });
      await db.mediaFrameLink.createMany({ data: [link('shot')], skipDuplicates: true });
      expect(await db.mediaFrameLink.count({ where: { caseId: cases[0] } })).toBe(1);
      await refused(() => db.mediaFrameLink.create({ data: link('elsewhere') }), 'media_frame_link_pictureId_caseId_fkey');
      await refused(() => db.mediaFrameLink.create({ data: link('elsewhere', cases[1]) }), 'media_frame_link_videoId_caseId_fkey');
      await refused(() => db.mediaFrameLink.create({ data: link('video') }), 'media_frame_link_two_files');
    });

    it('keep one reading for each version of the reader, and never rewrite it', async () => {
      const again = { caseId: cases[0]!, evidenceFileId: `${tag}-video`, readerVersion: 'v1', report: { other: true } };
      await db.mediaReading.createMany({ data: [again], skipDuplicates: true });
      expect((await db.mediaReading.findMany({ where: { caseId: cases[0] } })).map((r) => r.report)).toEqual([{}]);
      await refused(() => db.mediaReading.update({ where: { id: `${tag}-reading` }, data: { report: { other: true } } }), 'media_reading keeps what was written');
    });

    it('keep every correction and decision, each with a reason', async () => {
      const correction = { caseId: cases[0]!, evidenceFileId: `${tag}-video`, startsAt: day, enteredAs: 'x', source: 'memo', reason: 'fast', createdById: 'u1' };
      const made = await db.mediaClockCorrection.create({ data: correction });
      await refused(() => db.mediaClockCorrection.create({ data: { ...correction, reason: '  ' } }), 'media_clock_correction_explained');
      await refused(() => db.mediaClockCorrection.update({ where: { id: made.id }, data: { reason: 'slow' } }), 'media_clock_correction keeps what was written');
      const { id: linkId } = await db.mediaFrameLink.findFirstOrThrow({ where: { caseId: cases[0] } });
      const review = await db.mediaLinkReview.create({ data: { linkId, decision: 'REJECTED', reason: 'other street', reviewedById: 'u1' } });
      await refused(() => db.mediaLinkReview.update({ where: { id: review.id }, data: { decision: 'CONFIRMED' } }), 'media_link_review keeps what was written');
    });
  });
}
