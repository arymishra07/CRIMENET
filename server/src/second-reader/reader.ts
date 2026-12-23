/** What a second reader is asked and what it answers. No caller knows which provider is behind it. */
import type { z } from 'zod';

export type Region = 'us' | 'global';

export interface ReadRequest {
  /** One page of text with names hidden, or the cut-out of one field as a PNG. Never a whole file. */
  document: { text: string } | { picture: Buffer };
  question: string;
  schema: z.ZodType;
  effort: 'low' | 'medium';
  maxTokens: number;
  region: Region;
}

/** Tokens as the provider counts them. */
export interface Usage { input: number; output: number; cacheRead: number; cacheWrite: number }

/** Why there is no answer. None of these means that nothing was found. */
export type ReadError = 'REFUSED' | 'CUT_OFF' | 'WRONG_FORM' | 'TIMEOUT' | 'BROKEN_OFF' | 'BUSY' | 'NOT_ACCEPTED' | 'NOT_SENT';

export type ReadAnswer =
  | { ok: true; value: unknown; model: string; usage: Usage }
  /** `usage` is null when the provider may have done the work and did not say: then the most it can cost is counted. */
  | { ok: false; error: ReadError; model?: string; usage: Usage | null };

export interface Reader {
  provider: string;
  model: string;
  read(request: ReadRequest): Promise<ReadAnswer>;
  /** In billionths of a US dollar. */
  mostItCanCost(request: ReadRequest): bigint;
  costOf(usage: Usage, model: string, region: Region): bigint;
}
