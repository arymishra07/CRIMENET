/** How much of the model's context each part of a question may take. */
import { env } from '../env.js';

/** A chunk is at most 1000 characters; the rest is the wrapper around it. */
const CHARS_PER_CHUNK = 1_200;
const CHARS_PER_TOKEN = 4;

export function contextTokens(): number {
  return Number.parseInt(env.RAG_LONGCONTEXT_TOKENS || '100000', 10);
}

export function evidenceCharBudget(): number {
  return Math.floor(contextTokens() * 0.35) * CHARS_PER_TOKEN;
}

/** A case with no more chunks than this is read whole. More would be cut off without notice. */
export function wholeCaseChunkLimit(): number {
  return Math.floor(evidenceCharBudget() / CHARS_PER_CHUNK);
}
