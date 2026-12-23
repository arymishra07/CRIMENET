import { describe, it, expect, mock, beforeEach, afterEach } from 'bun:test';
import { searchCaseNarrative } from './narrative-vector.service.js';
import { env } from '../env.js';

// --- Mocks ----------------------------------------------------------------

const mockStoreQuery = mock(() => Promise.resolve([]));

// Mock the vector store factory so the service gets our in-memory store
mock.module('../providers/vector-store.factory.js', () => ({
  getVectorStore: () => ({
    query: mockStoreQuery,
    upsert: mock(() => Promise.resolve()),
    fetch: mock(() => Promise.resolve([])),
    delete: mock(() => Promise.resolve()),
    stats: mock(() => Promise.resolve({ totalRecordCount: 0 })),
  }),
}));

const mockEmbed = mock(() => Promise.resolve([[0.1, 0.2]]));

mock.module('../providers/embedding.provider.js', () => ({
  OpenAIEmbeddingProvider: class {
    embed = mockEmbed;
  },
}));

const mockRerank = mock((_query: string, _docs: string[], topN: number) =>
  Promise.resolve([])
);

mock.module('../providers/reranker.provider.js', () => ({
  getRerankerProvider: () => ({ rerank: mockRerank }),
}));

const mockPrismaFindMany = mock(() => Promise.resolve([]));
mock.module('../lib/db.js', () => ({
  default: {
    caseNarrativeEmbedding: {
      findMany: mockPrismaFindMany,
    },
  },
}));

// --- Tests ----------------------------------------------------------------

describe('Narrative Vector Service', () => {
  const originalRerankEnabled = env.RAG_RERANK_ENABLED;
  const originalHybridEnabled = env.RAG_HYBRID_SEARCH_ENABLED;

  beforeEach(() => {
    mockStoreQuery.mockClear();
    mockEmbed.mockClear();
    mockPrismaFindMany.mockClear();
    mockRerank.mockClear();
  });

  afterEach(() => {
    (env as any).RAG_RERANK_ENABLED = originalRerankEnabled;
    (env as any).RAG_HYBRID_SEARCH_ENABLED = originalHybridEnabled;
  });

  it('returns empty array when store returns no results', async () => {
    (env as any).RAG_RERANK_ENABLED = false;
    (env as any).RAG_HYBRID_SEARCH_ENABLED = false;

    mockStoreQuery.mockResolvedValueOnce([]);

    const results = await searchCaseNarrative('case-1', { retrievalQuery: 'query', rerankQuery: 'query' }, 2);
    expect(results.length).toBe(0);
    expect(mockRerank).not.toHaveBeenCalled();
  });

  it('searches normally when RAG_RERANK_ENABLED is false', async () => {
    (env as any).RAG_RERANK_ENABLED = false;
    (env as any).RAG_HYBRID_SEARCH_ENABLED = false;

    mockStoreQuery.mockResolvedValueOnce([
      { id: 'vec1', values: [0.1], metadata: { chunkId: 'c1' }, score: 0.9 },
      { id: 'vec2', values: [0.2], metadata: { chunkId: 'c2' }, score: 0.8 },
    ] as any);

    mockPrismaFindMany.mockResolvedValueOnce([
      { id: 'c1', textSnippet: 'doc1' },
      { id: 'c2', textSnippet: 'doc2' },
    ] as any);

    const results = await searchCaseNarrative('case-1', { retrievalQuery: 'query', rerankQuery: 'query' }, 2);

    expect(results.length).toBe(2);
    expect(results[0]?.text).toBe('doc1');
    expect(results[1]?.text).toBe('doc2');
    expect(mockRerank).not.toHaveBeenCalled();
    expect(mockStoreQuery).toHaveBeenCalled();
  });

  it('overfetches and reranks when RAG_RERANK_ENABLED is true', async () => {
    (env as any).RAG_RERANK_ENABLED = true;
    (env as any).RAG_HYBRID_SEARCH_ENABLED = false;

    mockStoreQuery.mockResolvedValueOnce([
      { id: 'vec1', values: [0.1], metadata: { chunkId: 'c1' }, score: 0.8 },
      { id: 'vec2', values: [0.2], metadata: { chunkId: 'c2' }, score: 0.9 },
    ] as any);

    mockPrismaFindMany.mockResolvedValueOnce([
      { id: 'c1', textSnippet: 'doc1' },
      { id: 'c2', textSnippet: 'doc2' },
    ] as any);

    mockRerank.mockResolvedValueOnce([
      { index: 1, score: 0.95 },
      { index: 0, score: 0.85 },
    ] as any);

    const results = await searchCaseNarrative('case-1', { retrievalQuery: 'query', rerankQuery: 'query' }, 2);

    expect(mockRerank).toHaveBeenCalled();
    expect(results.length).toBe(2);
    expect(results[0]?.text).toBe('doc2'); // reranked first
    expect(results[1]?.text).toBe('doc1');
  });

  it('falls back gracefully if reranking fails', async () => {
    (env as any).RAG_RERANK_ENABLED = true;
    (env as any).RAG_HYBRID_SEARCH_ENABLED = false;

    mockStoreQuery.mockResolvedValueOnce([
      { id: 'vec1', values: [0.1], metadata: { chunkId: 'c1' }, score: 0.8 },
      { id: 'vec2', values: [0.2], metadata: { chunkId: 'c2' }, score: 0.7 },
      { id: 'vec3', values: [0.3], metadata: { chunkId: 'c3' }, score: 0.6 },
    ] as any);

    mockPrismaFindMany.mockResolvedValueOnce([
      { id: 'c1', textSnippet: 'doc1' },
      { id: 'c2', textSnippet: 'doc2' },
      { id: 'c3', textSnippet: 'doc3' },
    ] as any);

    mockRerank.mockRejectedValueOnce(new Error('Reranker API down'));

    const results = await searchCaseNarrative('case-1', { retrievalQuery: 'query', rerankQuery: 'query' }, 2);

    // Fallback: original top k
    expect(results.length).toBe(2);
    expect(results[0]?.text).toBe('doc1');
    expect(results[1]?.text).toBe('doc2');
  });
});
