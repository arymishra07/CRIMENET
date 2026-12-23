import { env } from '../env.js';
import type { Pinecone } from '@pinecone-database/pinecone';
import { getPineconeClient } from './pinecone.client.js';
import { safeFetch } from '../utils/fetch.js';

export interface RerankerProvider {
  rerank(query: string, documents: string[], topN: number): Promise<{ index: number, score?: number }[]>;
}

export class PineconeRerankerProvider implements RerankerProvider {
  private pc: Pinecone;

  constructor() {
    this.pc = getPineconeClient();
  }

  async rerank(query: string, documents: string[], topN: number) {
    const response = await this.pc.inference.rerank({
      model: env.RAG_RERANK_MODEL,
      query,
      documents,
      topN,
      returnDocuments: false,
    });
    return response.data.map(d => ({ index: d.index, score: d.score as number }));
  }
}

export class HttpRerankerProvider implements RerankerProvider {
  async rerank(query: string, documents: string[], topN: number) {
    if (!env.RERANKER_BASE_URL) throw new Error('RERANKER_BASE_URL is required for http reranker');
    const response = await safeFetch(`${env.RERANKER_BASE_URL}/rerank`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query, documents, top_n: topN })
    });
    if (!response.ok) throw new Error('HTTP reranker failed');
    const data = await response.json() as any;
    // Assume standard bge-reranker format or similar { results: [{ index, score }] } or similar.
    return data.results || data;
  }
}

export class NoopRerankerProvider implements RerankerProvider {
  async rerank(query: string, documents: string[], topN: number) {
    // No reranker configured: keep the retrieval order and invent no score.
    return documents.slice(0, topN).map((_, idx) => ({ index: idx }));
  }
}

export function getRerankerProvider(): RerankerProvider {
  switch (env.RERANKER_PROVIDER) {
    case 'pinecone': return new PineconeRerankerProvider();
    case 'http': return new HttpRerankerProvider();
    case 'none': return new NoopRerankerProvider();
    default: return new NoopRerankerProvider();
  }
}
