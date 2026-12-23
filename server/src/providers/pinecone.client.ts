/** The only place a Pinecone SDK client is built. */
import { Pinecone } from '@pinecone-database/pinecone';
import { env } from '../env.js';
import { featureState } from '../config/features.js';
import { AppError } from '../types/app-error.js';
import { safeFetch } from '../utils/fetch.js';

/** Deleting vectors and counting them carries no case text, so it is allowed for every case, except at NONE. */
const NO_CASE_TEXT = /\/(?:vectors\/delete|describe_index_stats|indexes)(?:[/?]|$)/;

function fetchFor(url: string, init?: RequestInit): Promise<Response> {
  if (!NO_CASE_TEXT.test(url)) return safeFetch(url, init);
  const headers = new Headers(init?.headers);
  headers.set('x-data-classification', 'ROUTINE');
  return safeFetch(url, { ...init, headers });
}

export function getPineconeClient(): Pinecone {
  if (!env.PINECONE_API_KEY) throw AppError.notConfigured('Pinecone', featureState(env, 'pinecone').missing);
  return new Pinecone({ apiKey: env.PINECONE_API_KEY, fetchApi: fetchFor as any });
}
