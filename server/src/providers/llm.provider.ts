import { env } from '../env.js';
import { ChatOpenAI } from '@langchain/openai';
import { safeFetch } from '../utils/fetch.js';
import { featureState } from '../config/features.js';
import { AppError } from '../types/app-error.js';

export interface LLMProvider {
  getHarnessLlm(overrides?: { temperature?: number, useStrongModel?: boolean }): ChatOpenAI;
}

export class DefaultLLMProvider implements LLMProvider {
  getHarnessLlm(overrides?: { temperature?: number, useStrongModel?: boolean }): ChatOpenAI {
    const state = featureState(env, 'llm');
    if (!state.configured) throw AppError.notConfigured('The language model', state.missing);
    return new ChatOpenAI({
      // A self-hosted endpoint needs no key, but the client insists on a value.
      apiKey: env.LLM_API_KEY ?? 'local-endpoint',
      configuration: {
        baseURL: env.LLM_BASE_URL,
        fetch: safeFetch
      },
      model: overrides?.useStrongModel ? env.LLM_MODEL_STRONG : env.LLM_MODEL_FAST,
      temperature: overrides?.temperature ?? 0,
      maxRetries: env.LLM_MAX_RETRIES,
      timeout: env.LLM_TIMEOUT_MS,
    });
  }
}
