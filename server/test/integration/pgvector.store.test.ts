/** Needs a Postgres with the migrations applied: set PGVECTOR_TEST_URL. */
import { describe, it, expect } from 'bun:test';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../src/generated/prisma/client.js';
import { PgVectorStore } from '../../src/providers/pgvector.store.js';
import { vectorStoreContract } from '../contracts/vector-store.contract.js';

const url = Bun.env.PGVECTOR_TEST_URL;

if (!url) {
  describe.skip('PgVectorStore (set PGVECTOR_TEST_URL)', () => {
    it('runs against a real Postgres', () => {});
  });
} else {
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
  vectorStoreContract('pgvector', () => new PgVectorStore('text', 3, db));

  describe('PgVectorStore guards', () => {
    const store = new PgVectorStore('text', 3, db);

    it('rejects a vector of the wrong length', async () => {
      expect(store.upsert('guard', [{ id: 'x', values: [1, 2] }])).rejects.toThrow(/3 dimensions/);
      expect(store.query('guard', { vector: [1], topK: 1 })).rejects.toThrow(/3 dimensions/);
    });

    it('refuses a filter operator it cannot apply instead of ignoring it', async () => {
      expect(store.query('guard', { vector: [1, 0, 0], topK: 1, filter: { a: { $gt: 1 } } })).rejects.toThrow(/\$gt/);
    });

    it('keeps the text and face indexes apart', async () => {
      const face = new PgVectorStore('face', 3, db);
      const ns = `iso:${crypto.randomUUID()}`;
      await store.upsert(ns, [{ id: 'only-text', values: [1, 0, 0] }]);
      expect(await face.fetch(ns, ['only-text'])).toEqual([]);
    });
  });
}
