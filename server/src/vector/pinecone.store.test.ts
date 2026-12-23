import { describe, it, expect, mock, beforeEach } from 'bun:test';
import { PineconeStore } from '../providers/pinecone.store.js';
import { FakeVectorStore, FakePineconeIndex } from './fake-pinecone.js';

/**
 * VectorStore contract tests.
 * Both the Pinecone and fake backends must satisfy the same behaviour.
 */
describe('VectorStore contract – FakeVectorStore', () => {
  let store: FakeVectorStore;

  beforeEach(() => {
    store = new FakeVectorStore();
  });

  it('upserts and fetches records', async () => {
    await store.upsert('ns1', [{ id: 'v1', values: [0.1, 0.2] }]);
    const results = await store.fetch('ns1', ['v1']);
    expect(results.length).toBe(1);
    expect(results[0]?.id).toBe('v1');
  });

  it('deletes records', async () => {
    await store.upsert('ns1', [{ id: 'v1', values: [0.1] }]);
    await store.delete('ns1', ['v1']);
    const results = await store.fetch('ns1', ['v1']);
    expect(results.length).toBe(0);
  });

  it('query returns records up to topK', async () => {
    await store.upsert('ns1', [
      { id: 'v1', values: [0.1] },
      { id: 'v2', values: [0.2] },
      { id: 'v3', values: [0.3] },
    ]);
    const results = await store.query('ns1', { vector: [0.15], topK: 2 });
    expect(results.length).toBeLessThanOrEqual(2);
  });

  it('stats returns correct count', async () => {
    await store.upsert('ns1', [
      { id: 'v1', values: [0.1] },
      { id: 'v2', values: [0.2] },
    ]);
    const s = await store.stats('ns1');
    expect(s.totalRecordCount).toBe(2);
  });
});

/**
 * PineconeStore contract tests – same assertions but backed by FakePineconeIndex.
 * This proves our wrapper correctly adapts SDK-9 { records } / { ids } shapes.
 */
describe('PineconeStore – SDK 9 validation + contract', () => {
  let store: PineconeStore;
  let fakeIndex: FakePineconeIndex;

  beforeEach(() => {
    fakeIndex = new FakePineconeIndex();
    mock.module('@pinecone-database/pinecone', () => ({
      Pinecone: class {
        index() { return fakeIndex; }
      }
    }));
    store = new PineconeStore('test-index');
    // Override internal pc to use our fake
    (store as any).pc = { index: () => fakeIndex };
  });

  it('upserts via { records } and fake index stores correctly', async () => {
    await store.upsert('ns1', [{ id: 'vec1', values: [0.1, 0.2] }]);
    const data = fakeIndex.data['ns1'];
    expect(data?.['vec1']).toBeDefined();
  });

  it('fetches via { ids } and returns records', async () => {
    const ns = fakeIndex.namespace('ns1');
    await ns.upsert({ records: [{ id: 'vec1', values: [0.1, 0.2] }] });
    const results = await store.fetch('ns1', ['vec1']);
    expect(results.length).toBe(1);
    expect(results[0]?.id).toBe('vec1');
  });

  it('deletes via { ids }', async () => {
    const ns = fakeIndex.namespace('ns1');
    await ns.upsert({ records: [{ id: 'vec1', values: [0.1] }] });
    await store.delete('ns1', ['vec1']);
    const results = await store.fetch('ns1', ['vec1']);
    expect(results.length).toBe(0);
  });

  it('fake index throws if raw array passed to upsert (SDK-9 guard)', async () => {
    const ns = fakeIndex.namespace('ns1');
    await expect(ns.upsert([{ id: 'v1', values: [0.1] }])).rejects.toThrow(
      'PineconeArgumentError: array passed instead of { records }'
    );
    await expect(ns.upsert({ foo: 'bar' })).rejects.toThrow(
      'PineconeArgumentError: missing records key'
    );
  });

  it('fake index throws if raw array passed to fetch (SDK-9 guard)', async () => {
    const ns = fakeIndex.namespace('ns1');
    await expect(ns.fetch(['vec1'])).rejects.toThrow(
      'PineconeArgumentError: array passed instead of { ids }'
    );
  });

  it('fake index throws if raw array passed to deleteMany (SDK-9 guard)', async () => {
    const ns = fakeIndex.namespace('ns1');
    await expect(ns.deleteMany(['vec1'])).rejects.toThrow(
      'PineconeArgumentError: array passed instead of { ids }'
    );
  });
});
