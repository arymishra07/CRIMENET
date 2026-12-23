/** Sparse half of hybrid search. Only the Pinecone store supports it. */
import { env } from '../env.js';
import { getPineconeClient } from './pinecone.client.js';

export function hybridSearchEnabled(): boolean {
  return env.RAG_HYBRID_SEARCH_ENABLED && env.VECTOR_STORE === 'pinecone';
}

/** Weights the dense vector by alpha and returns it with the sparse vector weighted by 1 - alpha. */
export async function toHybridQuery(query: string, dense: number[]) {
  const result = await getPineconeClient().inference.embed({
    model: 'pinecone-sparse-english-v0',
    inputs: [query],
    parameters: { inputType: 'query', truncate: 'END' },
  });
  const sparse = result.data[0]!;
  if (sparse.vectorType !== 'sparse') throw new Error('Unexpected sparse vector shape');
  const alpha = env.RAG_HYBRID_ALPHA;
  return {
    vector: dense.map((v) => v * alpha),
    sparse: { indices: sparse.sparseIndices, values: sparse.sparseValues.map((v) => v * (1 - alpha)) },
  };
}
