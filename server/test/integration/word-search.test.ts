/** Needs a Postgres with the migrations applied: set PGVECTOR_TEST_URL. Its own rows are removed at the end. */
import { afterAll, beforeAll, describe, expect, it, mock } from 'bun:test';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../src/generated/prisma/client.js';
import { env } from '../../src/env.js';

const url = Bun.env.PGVECTOR_TEST_URL;

if (!url) {
  describe.skip('Search by words (set PGVECTOR_TEST_URL)', () => {
    it('runs against a real Postgres', () => {});
  });
} else {
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
  mock.module('../../src/lib/db.js', () => ({ default: db }));
  const { findByWords, searchWords } = await import('../../src/rag/word-search.js');
  const { retrieveNarrative } = await import('../../src/rag/retriever.js');

  const tag = `word-search-${Date.now()}`;
  const [mine, other] = [`${tag}-mine`, `${tag}-other`];
  const passage = (caseId: string, id: string, textSnippet: string, chunkIndex = 0) =>
    ({ id: `${tag}-${id}`, caseId, textSnippet, chunkIndex, contentHash: id, embeddingModel: 'none', embeddingDim: 1 });
  const search = async (question: string) => (await findByWords(mine, searchWords(question), 5)).map(({ chunkId }) => chunkId.slice(tag.length + 1));

  beforeAll(async () => {
    await db.policeStation.create({ data: { id: tag, name: tag, code: tag, district: 'Test', state: 'Test' } });
    for (const [i, id] of [mine, other].entries()) {
      await db.case.create({ data: { id, firNumber: `${i}`, firYear: 2026, policeStationId: tag, offenseType: 'Theft', narrative: '', occurredAt: new Date(), registeredAt: new Date() } });
    }
    await db.caseNarrativeEmbedding.createMany({
      data: [
        passage(mine, 'both', 'The Tractor was parked beside the well.'), passage(mine, 'one', 'A tractor was sold.', 1), passage(mine, 'hindi', 'ट्रैक्टर रात को खेत से चोरी हुआ।', 2),
        passage(mine, 'number', 'Call from 9000000001 for 40 seconds.', 3), passage(mine, 'percent', 'A discount of 100% was given.', 4), passage(other, 'theirs', 'The tractor by the well of another case.'),
        // More than is read whole, so that a search is needed.
        ...Array.from({ length: 150 }, (_, i) => passage(mine, `fill-${i}`, 'Nothing to see on this page.', 10 + i)),
      ],
    });
  });

  afterAll(async () => {
    await db.caseNarrativeEmbedding.deleteMany({ where: { caseId: { in: [mine, other] } } });
    await db.case.deleteMany({ where: { id: { in: [mine, other] } } });
    await db.policeStation.delete({ where: { id: tag } });
    await db.$disconnect();
  });

  describe('a search by the words of a question', () => {
    it('puts the passage with more of the words first, whatever their case, and stays inside the case', async () => {
      expect(await search('Where was the TRACTOR near the well?')).toEqual(['both', 'one']);
    });

    it('finds Hindi words, numbers and the singular of a plural', async () => {
      expect(await search('ट्रैक्टर कब चोरी हुआ?')).toEqual(['hindi']);
      expect(await search('who used 9000000001?')).toEqual(['number']);
      expect(await search('tractors')).toEqual(['both', 'one']);
    });

    it('looks for nothing when a question only asks, and signs of the search language are no wildcards', async () => {
      for (const question of ['about this case', 'yeh case kya hai?', 'इस केस के बारे में बताओ', '%%%', '']) expect(searchWords(question)).toEqual([]);
      expect(await search('%%% ___')).toEqual([]);
    });

    it('stands in for the search by meaning where no embeddings are set up', async () => {
      const before = env.EMBEDDING_MODEL;
      Object.assign(env, { EMBEDDING_MODEL: 'none' });
      try {
        expect((await retrieveNarrative(mine, 'Where is the tractor?', 'NARRATIVE')).map(({ text }) => text)).toEqual(['The Tractor was parked beside the well.', 'A tractor was sold.']);
      } finally {
        Object.assign(env, { EMBEDDING_MODEL: before });
      }
    });
  });
}
