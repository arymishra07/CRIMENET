/** Needs a Postgres with the migrations applied: set PGVECTOR_TEST_URL. Nothing is left behind. */
import { describe, it, expect } from 'bun:test';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../src/generated/prisma/client.js';
import { EXPECTED, runMergeScenario } from './merge.scenario.js';

const url = Bun.env.PGVECTOR_TEST_URL;

if (!url) {
  describe.skip('Person merge and undo (set PGVECTOR_TEST_URL)', () => {
    it('runs against a real Postgres', () => {});
  });
} else {
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });

  describe('Person merge and undo on Postgres', () => {
    it('moves the records and puts them back exactly', async () => {
      expect(await runMergeScenario(db)).toEqual(EXPECTED);
    }, 120_000);
  });
}
