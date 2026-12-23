import { logger } from '../utils/logger.js';
/**
 * Hardened LLM harness — unified entry point for all OpenAI calls.
 *
 * All language model interactions in the application go through this module
 * to ensure consistent timeouts, retry policies, and structured output parsing.
 * Callers should never instantiate `ChatOpenAI` directly or hand-roll
 * fetch wrappers — use `runStructuredLlm` or `runTextLlm` instead.
 */

import { ChatOpenAI } from '@langchain/openai';
import { PromptTemplate, ChatPromptTemplate } from '@langchain/core/prompts';
import type { BasePromptTemplate } from '@langchain/core/prompts';
import { StringOutputParser } from '@langchain/core/output_parsers';
import { z } from 'zod';
import { env } from '../env.js';
import { featureState } from '../config/features.js';

/**
 * Returns a centrally configured ChatOpenAI instance.
 * Applies API keys, timeouts, and max retry limits from the environment.
 */
import { DefaultLLMProvider } from '../providers/llm.provider.js';
import { assertMayLeave, whyItStays } from '../utils/fetch.js';

const llmProvider = new DefaultLLMProvider();

export function getHarnessLlm(overrides?: { temperature?: number }) {
  return llmProvider.getHarnessLlm(overrides);
}

/** Said here first: the model's client would retry the refusal and report it as a lost connection. */
const modelUrl = () => env.LLM_BASE_URL || 'https://api.openai.com/v1';
const checkBoundary = () => assertMayLeave(modelUrl());

/** Why no model answers: none is connected, the case may not leave the network, it did not reply, or the files were enough. */
export type NoModel = 'NOT_SET_UP' | 'STAYS_INSIDE' | 'NO_REPLY' | 'FILES_FIRST';

/** The owner wants a connected model asked only where the program has nothing of its own to show. */
export const modelIsFallback = (): boolean => env.LLM_USE === 'fallback';

/** Asked before a question is put to the model, so that nothing is sent only to find out. Null when it may be asked. */
export async function whyNoModel(): Promise<NoModel | null> {
  if (!featureState(env, 'llm').configured) return 'NOT_SET_UP';
  return (await whyItStays(modelUrl())) ? 'STAYS_INSIDE' : null;
}

// ── Circuit Breaker State ──
let consecutiveFailures = 0;
let lastFailureTime = 0;
const FAILURE_THRESHOLD = 3;
const COOLDOWN_MS = 60 * 1000; // 1 minute

/**
 * Checks if the LLM is currently available based on recent failure history.
 * If failures exceed the threshold, returns false until the cooldown expires.
 */
export function isLlmAvailable(): boolean {
  if (!featureState(env, 'llm').configured) return false;
  if (consecutiveFailures < FAILURE_THRESHOLD) return true;
  if (Date.now() - lastFailureTime > COOLDOWN_MS) {
    return true; // Allow a test request after cooldown
  }
  return false;
}

function recordSuccess() {
  consecutiveFailures = 0;
}

function recordFailure(error: unknown, context: string) {
  consecutiveFailures++;
  lastFailureTime = Date.now();
  // Not the message: the model's text, and with it the case, is part of some of them.
  const { name, status } = error as { name?: string; status?: number };
  logger.error({ name, status }, `[llm-harness] Error in ${context}`);
}

/**
 * Runs a prompt through the hardened LLM and enforces a structured JSON output.
 * 
 * @param prompt  A LangChain PromptTemplate or a raw string template.
 * @param schema  A Zod schema defining the exact output shape required.
 * @param input   The template variables to inject into the prompt.
 * @param context A label for logging to identify the caller (e.g., 'hyde', 'crag-grade').
 */
export async function runStructuredLlm<T>({
  prompt,
  schema,
  input,
  context,
}: {
  prompt: BasePromptTemplate | string;
  schema: z.ZodType<T>;
  input: Record<string, any>;
  context: string;
}): Promise<T> {
  await checkBoundary();
  // Tool calling is what compatible endpoints have in common. Their JSON-schema modes differ: some
  // reject an optional field, others a field of any type.
  const llm = getHarnessLlm().withStructuredOutput(schema, { method: 'functionCalling' });
  const promptTemplate =
    typeof prompt === 'string' ? PromptTemplate.fromTemplate(prompt) : prompt;

  try {
    const chain = promptTemplate.pipe(llm);
    const result = (await chain.invoke(input)) as T;
    recordSuccess();
    return result;
  } catch (error: any) {
    recordFailure(error, context);
    throw error;
  }
}

/**
 * Runs a prompt through the hardened LLM and returns raw text.
 * 
 * @param prompt  A LangChain PromptTemplate or a raw string template.
 * @param input   The template variables to inject into the prompt.
 * @param context A label for logging to identify the caller (e.g., 'hyde-document').
 */
export async function runTextLlm({
  prompt,
  input,
  context,
}: {
  prompt: BasePromptTemplate | string;
  input: Record<string, any>;
  context: string;
}): Promise<string> {
  await checkBoundary();
  const llm = getHarnessLlm();
  const promptTemplate =
    typeof prompt === 'string' ? PromptTemplate.fromTemplate(prompt) : prompt;
  const parser = new StringOutputParser();

  try {
    const chain = promptTemplate.pipe(llm).pipe(parser);
    const result = await chain.invoke(input);
    recordSuccess();
    return result;
  } catch (error: any) {
    recordFailure(error, context);
    throw error;
  }
}

