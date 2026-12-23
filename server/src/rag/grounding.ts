import { z } from 'zod';
import { runStructuredLlm } from '../lib/llm-harness.js';
import { passageLabel } from './evidence-block.js';
import type { RetrievedChunk } from './retriever.js';

export const GroundingEvaluationSchema = z.object({
  score: z.number().min(0).max(1),
  unsupportedSentences: z.array(z.string()),
  reasoning: z.string(),
  correctedAnswer: z.string()
});

const GROUNDING_PROMPT = `
You are an expert fact-checker. Review the provided answer and the source context.
Determine if every factual claim in the answer is directly supported by the context.

If a sentence in the answer is NOT supported by the context, add it to 'unsupportedSentences'.
Calculate a 'score' from 0.0 to 1.0 representing the proportion of supported claims.
Provide a 'correctedAnswer' which removes or flags the unsupported sentences. If the answer is already fully supported, 'correctedAnswer' should match the original answer.

Keep the citation labels such as [C1] and [G1] exactly where they are.
A passage or fact marked FIR is the complaint, not evidence. It supports only that the FIR says something: keep the words that say so. The same goes for one marked "Not proof yet".

Answer to evaluate:
{answer}

Source Context:
{context}
`;

export async function checkGroundedness(
  answer: string,
  chunks: RetrievedChunk[],
  graphFacts: string[] = []
): Promise<Omit<z.infer<typeof GroundingEvaluationSchema>, 'score'> & { score: number | null }> {
  const contextStr = chunks.map((c, i) => `${passageLabel(c, i)}\n${c.text}`).join('\n\n') +
                     '\n\n' + graphFacts.map((f, idx) => `[G${idx + 1}]\n${f}`).join('\n');

  try {
    const result = await runStructuredLlm({
      prompt: GROUNDING_PROMPT,
      schema: GroundingEvaluationSchema,
      input: { answer, context: contextStr },
      context: 'rag-grounding'
    });
    return result;
  } catch {
    // The answer is still shown, marked as not checked.
    return {
      score: null,
      unsupportedSentences: [],
      reasoning: 'Groundedness check failed.',
      correctedAnswer: answer
    };
  }
}
