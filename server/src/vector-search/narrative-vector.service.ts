import { logger } from '../utils/logger.js';
import { getVectorStore } from '../providers/vector-store.factory.js';
import { OpenAIEmbeddingProvider } from '../providers/embedding.provider.js';
import { getRerankerProvider } from '../providers/reranker.provider.js';
import { hybridSearchEnabled, toHybridQuery } from '../providers/sparse.provider.js';
import { env } from '../env.js';
import { withCaseData } from '../security/case-data.js';
import prisma from '../lib/db.js';
import { dropDecoys } from '../dlp/tripwire-scope.js';

export interface SemanticSearchResult {
  text: string;
  metadata: Record<string, unknown>;
  score?: number;
}

export function searchCaseNarrative(
  caseId: string,
  queries: { retrievalQuery: string; rerankQuery: string },
  k: number = 5,
): Promise<SemanticSearchResult[]> {
  return withCaseData(caseId, () => search(caseId, queries, k));
}

async function search(
  caseId: string,
  queries: { retrievalQuery: string; rerankQuery: string },
  k: number,
): Promise<SemanticSearchResult[]> {
  const namespace = `case:${caseId}`;
  const store = getVectorStore();
  const embeddingProvider = new OpenAIEmbeddingProvider();
  
  const fetchCount = env.RAG_RERANK_ENABLED ? Math.max(k * 4, 20) : k;

  // 1. Embed query
  const [denseVector] = await embeddingProvider.embed([queries.retrievalQuery]);
  const vectors = hybridSearchEnabled()
    ? await toHybridQuery(queries.retrievalQuery, denseVector!)
    : { vector: denseVector! };

  // 2. Query vector store
  const rawResults = await store.query(namespace, { ...vectors, topK: fetchCount });

  if (rawResults.length === 0) return [];

  // 3. Hydrate text from Postgres
  const chunkIds = rawResults.map(r => r.metadata?.chunkId).filter(Boolean) as string[];
  const dbChunks = await prisma.caseNarrativeEmbedding.findMany({
    where: { 
      id: { in: chunkIds },
      caseId: caseId
    }
  });

  const realChunks = await dropDecoys('EVIDENCE_FILE', dbChunks, (c) => c.evidenceFileId);
  const chunkMap = new Map(realChunks.map(c => [c.id, c.textSnippet]));

  let results = rawResults.map(r => ({
    doc: {
      pageContent: chunkMap.get(r.metadata!.chunkId as string) || '',
      metadata: r.metadata!
    },
    score: r.score ?? 0
  })).filter(r => r.doc.pageContent !== '');

  // 4. Rerank using the configured provider
  if (env.RAG_RERANK_ENABLED && results.length > 0) {
    try {
      const reranker = getRerankerProvider();
      const documents = results.map(r => r.doc.pageContent);
      const rankedResults = await reranker.rerank(queries.rerankQuery, documents, env.RAG_RERANK_TOP_N);

      const rerankedResults: typeof results = [];
      for (const ranked of rankedResults) {
        const original = results[ranked.index];
        if (original) {
          rerankedResults.push({ doc: original.doc, score: ranked.score ?? original.score });
        }
      }
      results = rerankedResults;
    } catch (error) {
      logger.warn({ name: (error as Error).name }, '[narrative-vector] Reranking failed');
      results = results.slice(0, k);
    }
  }

  return results.slice(0, k).map(r => ({
    text: r.doc.pageContent,
    metadata: r.doc.metadata,
    score: r.score,
  }));
}
