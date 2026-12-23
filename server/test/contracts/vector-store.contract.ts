/**
 * Behaviour every VectorStore backend must have. Run by the unit suite (in-memory fake) and by
 * the integration suite (real pgvector; Pinecone only when a key is given).
 */
import { describe, it, expect, beforeEach } from 'bun:test';
import type { VectorStore } from '../../src/providers/vector.store.js';

export function vectorStoreContract(name: string, makeStore: () => VectorStore, namespacePrefix = 'contract') {
  describe(`VectorStore contract: ${name}`, () => {
    let store: VectorStore;
    let ns: string;

    beforeEach(() => {
      store = makeStore();
      ns = `${namespacePrefix}:${crypto.randomUUID()}`;
    });

    const seed = () =>
      store.upsert(ns, [
        { id: 'east', values: [1, 0, 0], metadata: { type: 'fact', station: 'A' } },
        { id: 'north', values: [0, 1, 0], metadata: { type: 'journal', station: 'A' } },
        { id: 'north-east', values: [0.7, 0.7, 0], metadata: { type: 'fact', station: 'B' } },
      ]);

    it('returns the nearest records first, with scores and metadata', async () => {
      await seed();
      const result = await store.query(ns, { vector: [1, 0.05, 0], topK: 2 });
      expect(result.map((r) => r.id)).toEqual(['east', 'north-east']);
      expect(result[0]!.score!).toBeGreaterThan(result[1]!.score!);
      expect(result[0]!.metadata?.station).toBe('A');
    });

    it('applies equality, $eq and $in metadata filters', async () => {
      await seed();
      const ids = async (filter: Record<string, unknown>) =>
        (await store.query(ns, { vector: [1, 0, 0], topK: 10, filter })).map((r) => r.id).sort();
      expect(await ids({ type: 'fact' })).toEqual(['east', 'north-east']);
      expect(await ids({ station: { $eq: 'B' } })).toEqual(['north-east']);
      expect(await ids({ station: { $in: ['B', 'C'] } })).toEqual(['north-east']);
      expect(await ids({ type: 'fact', station: 'A' })).toEqual(['east']);
    });

    it('keeps namespaces apart', async () => {
      await seed();
      expect(await store.query(`${ns}:other`, { vector: [1, 0, 0], topK: 5 })).toEqual([]);
      expect(await store.fetch(`${ns}:other`, ['east'])).toEqual([]);
    });

    it('overwrites on a repeated upsert, fetches values and deletes', async () => {
      await seed();
      await store.upsert(ns, [{ id: 'east', values: [0, 0, 1], metadata: { type: 'fact' } }]);
      const [east] = await store.fetch(ns, ['east']);
      expect(east!.values).toEqual([0, 0, 1]);
      await store.delete(ns, ['east', 'missing']);
      expect(await store.fetch(ns, ['east'])).toEqual([]);
      expect((await store.stats(ns)).totalRecordCount).toBe(2);
    });
  });
}
