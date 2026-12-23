/** Needs a Postgres with the migrations applied: set PGVECTOR_TEST_URL. The rows stay: a stored version refuses removal, and the database is thrown away. */
import { afterAll, beforeAll, describe, expect, it, mock } from 'bun:test';
import { Readable } from 'node:stream';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../src/generated/prisma/client.js';
import { noStore } from '../helpers/working-copies.js';

const url = Bun.env.PGVECTOR_TEST_URL;

if (!url) {
  describe.skip('The same file sent at the same moment (set PGVECTOR_TEST_URL)', () => {
    it('runs against a real Postgres', () => {});
  });
} else {
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
  mock.module('../../src/lib/db.js', () => ({ default: db }));
  const stored = new Set<string>();
  mock.module('../../src/storage/object-store.js', () => ({
    ...noStore,
    uploadStream: async (key: string, body: Readable) => { for await (const _ of body) void _; stored.add(key); return key; },
    removeStored: async (key: string) => void stored.delete(key),
  }));
  const { ingest } = await import('../../src/evidence/evidence-intake.service.js');
  const tag = `upload-race-${Date.now()}`;
  let caseId = '';

  const send = (text: string) => ingest({ user: undefined, caseId, stream: Readable.from([Buffer.from(text)]), fileName: 'a.csv', declaredMime: 'text/csv', origin: 'UPLOAD' });

  describe('The same file sent at the same moment, on Postgres', () => {
    beforeAll(async () => {
      const station = await db.policeStation.create({ data: { name: tag, code: tag, district: 'd', state: 's' } });
      const day = new Date('2026-01-01T00:00:00Z');
      caseId = (await db.case.create({
        data: { firNumber: tag, firYear: 2026, policeStationId: station.id, offenseType: 'THEFT', narrative: 'scenario', occurredAt: day, registeredAt: day },
      })).id;
    });
    afterAll(() => db.$disconnect());

    it('keeps one record and tells every other sender that it is there already', async () => {
      for (let round = 0; round < 10; round += 1) {
        const answers = await Promise.all([1, 2, 3].map(() => send(`a,b\n${tag},${round}\n`)));
        expect(answers.filter(({ duplicate }) => !duplicate)).toHaveLength(1);
        expect(new Set(answers.map(({ id }) => id)).size).toBe(1);
      }
      expect(await db.evidenceFile.count({ where: { caseId } })).toBe(10);
      // Nothing is left of the files that were there already.
      const kept = await db.evidenceFile.findMany({ where: { caseId }, select: { id: true } });
      expect([...stored].sort()).toEqual(kept.map(({ id }) => `quarantine/${id}/original.csv`).sort());
    });
  });
}
