import { env } from '../env.js';
import { safeFetch } from '../utils/fetch.js';
import { featureState } from '../config/features.js';
import { AppError } from '../types/app-error.js';
import crypto from 'node:crypto';

export interface EmbeddingProvider {
  model: string;
  dim: number;
  embed(texts: string[]): Promise<number[][]>;
}

const OPENAI_URL = 'https://api.openai.com/v1';

export class OpenAIEmbeddingProvider implements EmbeddingProvider {
  public model: string;
  public dim: number;
  private apiKey: string | undefined;
  private baseUrl: string;

  constructor() {
    this.model = env.EMBEDDING_MODEL || 'text-embedding-3-small';
    this.dim = env.EMBEDDING_DIM || 1536;
    const llmUrl = env.LLM_BASE_URL || OPENAI_URL;
    this.baseUrl = env.EMBEDDING_BASE_URL || llmUrl;
    // The model key belongs to the model's endpoint and is never sent to another one.
    const sameEndpoint = this.baseUrl.replace(/\/+$/, '') === llmUrl.replace(/\/+$/, '');
    this.apiKey = env.EMBEDDING_API_KEY ?? (sameEndpoint ? env.LLM_API_KEY : undefined);
  }

  async embed(texts: string[]): Promise<number[][]> {
    if (!texts || texts.length === 0) return [];
    const state = featureState(env, 'embeddings');
    if (!state.configured) throw AppError.notConfigured('Embeddings', state.missing);

    // Simple batching strategy to avoid going over OpenAI limits
    const BATCH_SIZE = 100;
    const results: number[][] = [];

    for (let i = 0; i < texts.length; i += BATCH_SIZE) {
      const batch = texts.slice(i, i + BATCH_SIZE);
      
      const response = await safeFetch(`${this.baseUrl.replace(/\/+$/, '')}/embeddings`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(this.apiKey ? { 'Authorization': `Bearer ${this.apiKey}` } : {})
        },
        body: JSON.stringify({
          input: batch,
          model: this.model,
          dimensions: this.dim
        })
      });

      if (!response.ok) {
        // Its reply may repeat the text it was sent, and this message is stored and logged.
        throw new Error(`The embedding service answered ${response.status}`);
      }

      const data = await response.json() as any;
      
      // Ensure results are in the same order
      data.data.sort((a: any, b: any) => a.index - b.index);
      for (const item of data.data) {
        results.push(item.embedding);
      }
    }

    return results;
  }
}

export function computeContentHash(text: string): string {
  return crypto.createHash('sha256').update(text).digest('hex');
}
