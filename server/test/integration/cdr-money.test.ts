/** Needs a Postgres with the migrations applied: set PGVECTOR_TEST_URL. Nothing is left behind. */
import { describe, it, expect } from 'bun:test';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../src/generated/prisma/client.js';
import { EXPECTED, runCdrMoneyScenario } from './cdr-money.scenario.js';

const url = Bun.env.PGVECTOR_TEST_URL;

if (!url) {
  describe.skip('CDR and money queries (set PGVECTOR_TEST_URL)', () => {
    it('runs against a real Postgres', () => {});
  });
} else {
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });

  describe('CDR and money queries on Postgres', () => {
    it('return what the imported records show', async () => {
      expect(await runCdrMoneyScenario(db)).toEqual(EXPECTED);
    }, 120_000);
  });
}
