import { z } from 'zod';
import { runStructuredLlm } from '../lib/llm-harness.js';
import type { RetrievedChunk } from './retriever.js';

export const ChunkGradeSchema = z.object({
  isRelevant: z.boolean(),
  reasoning: z.string(),
  relevantSentences: z.array(z.string()).optional()
});

const CRAG_CHUNK_PROMPT = `
You are evaluating whether a specific document chunk contains information relevant to the user's question.
If it is relevant, extract the EXACT sentences that answer or relate to the question.
If it is completely irrelevant, set isRelevant to false.

Question: {question}

Chunk Text:
{text}
`;

export async function gradeChunk(question: string, chunk: RetrievedChunk): Promise<{ chunk: RetrievedChunk, isRelevant: boolean, filteredText: string, score: number }> {
  // We can use the reranker score if it exists as a heuristic.
  // The prompt says "score every chunk with the reranker/grader -> Correct if any score >= tauHigh".
  // If we already reranked in `retriever.ts`, we have the scores.
  const tauHigh = 0.75;
  const tauLow = 0.25;
  
  const score = chunk.score ?? 0;
  
  if (score >= tauHigh) {
    // LLM Decompose-and-recompose for Correct chunks to filter sentences
    try {
      const res = await runStructuredLlm({
        prompt: CRAG_CHUNK_PROMPT,
        schema: ChunkGradeSchema,
        input: { question, text: chunk.text },
        context: 'rag-crag-grade'
      });
      return { 
        chunk, 
        isRelevant: res.isRelevant, 
        filteredText: res.isRelevant && res.relevantSentences?.length ? res.relevantSentences.join(' ') : chunk.text,
        score 
      };
    } catch {
      return { chunk, isRelevant: true, filteredText: chunk.text, score };
    }
  } else if (score < tauLow) {
    return { chunk, isRelevant: false, filteredText: '', score };
  } else {
    return { chunk, isRelevant: true, filteredText: chunk.text, score }; // Ambiguous boundary
  }
}

export type CragEvaluation = {
  grade: 'CORRECT' | 'AMBIGUOUS' | 'INCORRECT';
  chunks: RetrievedChunk[];
};

export async function evaluateRetrieval(question: string, chunks: RetrievedChunk[]): Promise<CragEvaluation> {
  if (chunks.length === 0) return { grade: 'INCORRECT', chunks: [] };
  // A whole case file is read as it is: grading it would be one model call for every passage.
  if (chunks.every(c => c.metadata?.wholeCase)) return { grade: 'CORRECT', chunks };

  const tauHigh = 0.75;
  const tauLow = 0.25;

  const maxScore = Math.max(...chunks.map(c => c.score ?? 0));

  if (maxScore >= tauHigh) {
    // Grade and filter
    const graded = await Promise.all(chunks.map(c => gradeChunk(question, c)));
    const relevant = graded.filter(g => g.isRelevant).map(g => ({ ...g.chunk, text: g.filteredText }));
    return { grade: 'CORRECT', chunks: relevant };
  } else if (maxScore < tauLow) {
    return { grade: 'INCORRECT', chunks: [] };
  } else {
    return { grade: 'AMBIGUOUS', chunks };
  }
}
