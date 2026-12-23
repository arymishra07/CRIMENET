import { env } from '../env.js';
import prisma from '../lib/db.js';
import { getRerankerProvider } from '../providers/reranker.provider.js';
import { getVectorStore } from '../providers/vector-store.factory.js';
import { hybridSearchEnabled, toHybridQuery } from '../providers/sparse.provider.js';
import { featureState } from '../config/features.js';
import { OpenAIEmbeddingProvider } from '../providers/embedding.provider.js';
import { ChatPromptTemplate } from '@langchain/core/prompts';
import { StringOutputParser } from '@langchain/core/output_parsers';
import { getHarnessLlm } from '../lib/llm-harness.js';
import type { SemanticSearchResult } from '../vector-search/narrative-vector.service.js';
import { wholeCaseChunkLimit } from './budget.js';
import { dropDecoys } from '../dlp/tripwire-scope.js';
import { findByWords, searchWords } from './word-search.js';

export interface RetrievedChunk extends SemanticSearchResult {
  chunkId: string;
  /** What to call it when it was read from an FIR; absent on evidence. */
  fir?: string;
}

const HYDE_PROMPT = ChatPromptTemplate.fromMessages([
  ['system', 'Write a hypothetical excerpt from a police intelligence report that perfectly answers the question. Do not explain, just write the excerpt.'],
  ['user', '{question}']
]);

const MULTI_QUERY_PROMPT = ChatPromptTemplate.fromMessages([
  ['system', 'You are an AI assistant. Generate 2 different paraphrased versions of the user question to aid in dense vector retrieval. Output exactly 2 lines.'],
  ['user', '{question}']
]);

export async function generateRetrievalVariants(question: string, useHyde: boolean): Promise<string[]> {
  const variants = [question];
  if (!useHyde) return variants;

  if (featureState(env, 'llm').configured) {
    const llm = getHarnessLlm();
    try {
      const [hydeRes, mqRes] = await Promise.all([
        HYDE_PROMPT.pipe(llm).pipe(new StringOutputParser()).invoke({ question }),
        MULTI_QUERY_PROMPT.pipe(llm).pipe(new StringOutputParser()).invoke({ question })
      ]);
      variants.push(hydeRes);
      variants.push(...mqRes.split('\n').filter(l => l.trim().length > 0).slice(0, 2));
    } catch (e) {
      // fallback gracefully
    }
  }
  return variants;
}

export function fuseResults(resultsLists: RetrievedChunk[][], k = 60, limit = 40): RetrievedChunk[] {
  const scores = new Map<string, { doc: RetrievedChunk, rrfScore: number }>();
  
  for (const list of resultsLists) {
    list.forEach((res, index) => {
      const id = res.chunkId;
      const rank = index + 1;
      const current = scores.get(id) || { doc: res, rrfScore: 0 };
      current.rrfScore += 1 / (k + rank);
      scores.set(id, current);
    });
  }

  return Array.from(scores.values())
    .sort((a, b) => b.rrfScore - a.rrfScore)
    .map(x => x.doc)
    .slice(0, limit);
}

export async function checkSmallCaseMode(caseId: string): Promise<boolean> {
  const count = await prisma.caseNarrativeEmbedding.count({ where: { caseId } });
  return count <= wholeCaseChunkLimit();
}

export async function retrieveSmallCase(caseId: string): Promise<RetrievedChunk[]> {
  const found = await prisma.caseNarrativeEmbedding.findMany({
    where: { caseId },
    orderBy: [{ evidenceFileId: 'asc' }, { chunkIndex: 'asc' }]
  });
  const chunks = await dropDecoys('EVIDENCE_FILE', found, (c) => c.evidenceFileId);
  return chunks.map(c => ({
    text: c.textSnippet,
    chunkId: c.id,
    // Nothing was ranked: the model reads the whole file, so no passage needs grading.
    metadata: { chunkId: c.id, evidenceFileId: c.evidenceFileId, wholeCase: true },
    score: 1.0
  }));
}

export async function retrieveLookup(caseId: string, question: string, entities: any[]): Promise<RetrievedChunk[]> {
  const textMatches = await prisma.caseNarrativeEmbedding.findMany({
    where: { caseId, textSnippet: { contains: entities[0]?.mention || question, mode: 'insensitive' } },
    take: 10
  });

  return (await dropDecoys('EVIDENCE_FILE', textMatches, (c) => c.evidenceFileId)).map(c => ({
    text: c.textSnippet,
    chunkId: c.id,
    metadata: { chunkId: c.id },
    score: 1.0
  }));
}

export async function retrieveNarrative(caseId: string, question: string, intent: string): Promise<RetrievedChunk[]> {
  const isSmallCase = await checkSmallCaseMode(caseId);
  if (isSmallCase) {
    return retrieveSmallCase(caseId);
  }
  // Some providers of a model have no embeddings. Without them the words of the question are looked for.
  if (!featureState(env, 'embeddings').configured) return findByWords(caseId, searchWords(question), 8);

  const wordCount = question.split(/\s+/).length;
  const useHyde = wordCount >= 6 && intent !== 'LOOKUP';
  const variants = await generateRetrievalVariants(question, useHyde);
  
  const store = getVectorStore();
  const embeddingProvider = new OpenAIEmbeddingProvider();
  const namespace = `case:${caseId}`;

  const fetchVariant = async (v: string): Promise<RetrievedChunk[]> => {
    const [dense] = await embeddingProvider.embed([v]);
    const search = hybridSearchEnabled() ? await toHybridQuery(v, dense!) : { vector: dense! };

    const res = await store.query(namespace, { ...search, topK: 40 });
    return res.map(r => ({
      text: '',
      chunkId: r.metadata?.chunkId as string,
      metadata: r.metadata || {},
      score: r.score
    }));
  };

  const resultsLists = await Promise.all(variants.map(fetchVariant));
  let fused = fuseResults(resultsLists, 60, 40);

  if (fused.length > 0) {
    const chunkIds = fused.map(f => f.chunkId);
    const dbChunks = await prisma.caseNarrativeEmbedding.findMany({ where: { id: { in: chunkIds }, caseId } });
    
    // Parent-child small-to-big
    const chunksToFetch = dbChunks.map(c => c.parentChunkId || c.id);
    const parents = await prisma.caseNarrativeEmbedding.findMany({ where: { id: { in: chunksToFetch }, caseId } });
    const finalChunks = await dropDecoys('EVIDENCE_FILE', parents, (c) => c.evidenceFileId);
    const chunkMap = new Map(finalChunks.map(c => [c.id, c]));
    
    fused = fused.map(f => {
      const originalDb = dbChunks.find(d => d.id === f.chunkId);
      if (!originalDb) return null;
      const targetDb = chunkMap.get(originalDb.parentChunkId || originalDb.id);
      if (!targetDb) return null;
      return { ...f, text: targetDb.textSnippet, chunkId: targetDb.id };
    }).filter(Boolean) as RetrievedChunk[];
  }

  if (fused.length > 0 && env.RAG_RERANK_ENABLED) {
    try {
      const reranker = getRerankerProvider();
      const rankedResults = await reranker.rerank(question, fused.map(f => f.text), 8);
      const reranked: RetrievedChunk[] = [];
      for (const ranked of rankedResults) {
        if (fused[ranked.index]) {
          reranked.push({ ...fused[ranked.index]!, score: ranked.score ?? fused[ranked.index]!.score });
        }
      }
      fused = reranked;
    } catch (_err) {
      fused = fused.slice(0, 8);
    }
  }

  return fused.slice(0, 8);
}
