/** Needs a Postgres with the migrations applied: set PGVECTOR_TEST_URL. Its own rows are removed at the end. Nothing is sent anywhere. */
import { afterAll, beforeAll, beforeEach, describe, expect, it, mock } from 'bun:test';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../src/generated/prisma/client.js';
import { ALL_ON } from '../helpers/second-reader.js';

const url = Bun.env.PGVECTOR_TEST_URL;

if (!url) {
  describe.skip('Calls of the second reader side by side (set PGVECTOR_TEST_URL)', () => {
    it('runs against a real Postgres', () => {});
  });
} else {
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
  const env: Record<string, unknown> = { ...ALL_ON };
  mock.module('../../src/env.js', () => ({ env }));
  mock.module('../../src/lib/db.js', () => ({ default: db }));
  const { finish, reserve, spentThisMonth } = await import('../../src/second-reader/calls.js');

  const tag = `second-reader-${Date.now()}`;
  const DOLLAR = 1_000_000_000n;
  let caseId = '';
  const approval = { id: tag, provider: 'Anthropic', region: 'us', approvedBy: 'Invented Commissioner', reference: 'TEST/1', approvedOn: new Date('2026-12-01'), recordedById: tag };
  const call = (inputKey: string, page = 1) => ({
    caseId, evidenceFileId: tag, page, part: 'bill-fields' as const, target: 'page', sourceKey: inputKey, inputKey, promptVersion: 'test', approvalId: tag,
    provider: 'Anthropic', region: 'us', askedModel: 'stand-in', picture: false, hidden: 0, startedById: tag, costNanoUsd: DOLLAR,
  });
  const outcomes = async (calls: Array<Promise<unknown>>) => {
    const settled = await Promise.allSettled(calls);
    return { through: settled.filter(({ status }) => status === 'fulfilled').length, refused: settled.flatMap((one) => (one.status === 'rejected' ? [(one.reason as { statusCode?: number }).statusCode] : [])) };
  };
  // Awaited here: a Prisma call that is only returned from beforeEach() is never sent.
  /** What the database said. (Bun's `expect().rejects` can wait for ever on these.) */
  const saidTo = async (work: () => Promise<unknown>): Promise<string> => {
    try {
      await work();
      return 'done';
    } catch (error) {
      return String((error as Error).message);
    }
  };
  const clear = async () => {
    await db.secondReading.deleteMany({ where: { evidenceFileId: tag } });
  };

  beforeAll(async () => {
    const station = await db.policeStation.create({ data: { name: tag, code: tag, district: 'd', state: 's' } });
    const day = new Date('2026-01-01T00:00:00Z');
    caseId = (await db.case.create({ data: { firNumber: tag, firYear: 2026, policeStationId: station.id, offenseType: 'THEFT', narrative: 'scenario', occurredAt: day, registeredAt: day } })).id;
    await db.evidenceFile.create({
      data: { id: tag, caseId, originalFileName: 'a.pdf', declaredMimeType: 'application/pdf', detectedMimeType: 'application/pdf', sizeBytes: 1, sha256Hash: tag, sha512Hash: tag, storageKey: tag },
    });
    await db.secondReaderApproval.create({ data: approval });
  });
  beforeEach(clear);
  afterAll(async () => {
    await clear();
    await db.secondReaderApproval.deleteMany({ where: { recordedById: tag } });
    await db.evidenceFile.deleteMany({ where: { id: tag } });
    if (caseId) await db.case.delete({ where: { id: caseId } });
    await db.policeStation.deleteMany({ where: { code: tag } });
    await db.$disconnect();
  });

  describe('Calls of the second reader on Postgres', () => {
    it('never pass the spending limit together', async () => {
      env.CLAUDE_MONTHLY_LIMIT_USD = '3';
      const { through, refused } = await outcomes(Array.from({ length: 8 }, (_, i) => reserve(call(`${tag}-${i}`, i))));
      expect({ through, refused }).toEqual({ through: 3, refused: [429, 429, 429, 429, 429] });
      expect((await spentThisMonth()).nanoUsd).toBe(3n * DOLLAR);
    });

    it('ask one question once, and give its answer to the next', async () => {
      env.CLAUDE_MONTHLY_LIMIT_USD = 'none';
      expect(await outcomes(Array.from({ length: 5 }, () => reserve(call(tag))))).toEqual({ through: 1, refused: [409, 409, 409, 409] });
      const { id } = await db.secondReading.findFirstOrThrow({ where: { inputKey: tag } });
      await finish(id, { answeredBy: 'stand-in', usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 }, costNanoUsd: 5n }, { found: [] }, 0);
      expect((await reserve(call(tag))).done).toMatchObject({ id, state: 'DONE', costNanoUsd: 5n });
    });

    it('cannot be stored as an answer without a result, as an error without a reason, or twice for one question', async () => {
      const store = async (data: object) => db.secondReading.create({ data: { ...call(tag), ...data } });
      expect(await saidTo(() => store({ state: 'DONE', finishedAt: new Date() }))).toContain('second_reading_result_when_done');
      expect(await saidTo(() => store({ state: 'ERROR', finishedAt: new Date() }))).toContain('second_reading_error_said');
      expect(await saidTo(() => store({}))).toBe('done');
      expect(await saidTo(() => store({}))).toContain('second_reading_one_answer');
    });

    it('rest on one approval at a time', async () => {
      expect(await saidTo(async () => db.secondReaderApproval.create({ data: { ...approval, id: `${tag}-2` } }))).toContain('second_reader_approval_one');
    });
  });
}
