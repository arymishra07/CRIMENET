import { z } from 'zod';
import { env } from '../env.js';
import { NOT_STARTED, isStarted } from '../config/optional-parts.js';
import { serviceHeaders } from '../utils/service-headers.js';
import { safeFetch } from '../utils/fetch.js';

/** Mirrors `ExtractResponse` in ner-service/main.py. Absent values arrive as `null`. */
const optionalText = z.string().nullish().transform((value) => value ?? undefined);
const optionalScore = z.number().nullish().transform((value) => value ?? undefined);

const responseSchema = z.object({
  entities: z.array(
    z.object({
      start: z.number().int(),
      end: z.number().int(),
      text: z.string(),
      label: z.string(),
      normalized: optionalText,
      confidence: optionalScore,
      source: z.string(),
    }),
  ),
  relations: z.array(
    z.object({
      subject: z.string(),
      predicate: z.string(),
      object: z.string(),
      confidence: optionalScore,
      evidenceSpan: optionalText,
    }),
  ),
});

export type NERResponse = z.infer<typeof responseSchema>;
export type ExtractedEntity = NERResponse['entities'][number];
export type ExtractedRelation = NERResponse['relations'][number];

const AT_ONCE = 3;

/** The service refused the request or answered with something else; asking again cannot help. */
class NerContractError extends Error {}

/** `rulesOnly` finds numbers, dates and the like but no names: a printed form's labels are not people. */
export type NerInput = string | { text: string; rulesOnly: boolean };

async function extractOne(input: NerInput, maxRetries: number, timeoutMs: number): Promise<NERResponse> {
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await safeFetch(`${env.NER_SERVICE_URL}/extract`, {
        method: 'POST',
        headers: serviceHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(typeof input === 'string' ? { text: input } : { text: input.text, rules_only: input.rulesOnly }),
        signal: AbortSignal.timeout(timeoutMs),
      });

      if (!response.ok) {
        const message = `NER service failed with status ${response.status}`;
        const retryable = response.status >= 500 || response.status === 429;
        throw retryable ? new Error(message) : new NerContractError(message);
      }

      const parsed = responseSchema.safeParse(await response.json());
      if (!parsed.success) throw new NerContractError('NER service sent an unexpected reply');
      return parsed.data;
    } catch (err) {
      if (err instanceof NerContractError || attempt >= maxRetries) throw err;
      await new Promise((resolve) => setTimeout(resolve, 2 ** attempt * 500));
    }
  }
}

/**
 * Runs the NER service over each text. The service takes one text per request. A few are
 * asked together: its models run on the CPU, and more at once only wait for each other. Result `i`
 * belongs to `texts[i]`.
 */
export async function extractEntitiesAndRelations(
  texts: NerInput[],
  maxRetries = 3,
  timeoutMs = 60_000,
): Promise<NERResponse[]> {
  if (!isStarted(env, 'names')) throw new NerContractError(NOT_STARTED.names);
  const results = new Array<NERResponse>(texts.length);
  let next = 0;
  let failed = false;
  const worker = async () => {
    while (next < texts.length && !failed) {
      const i = next++;
      try {
        results[i] = await extractOne(texts[i]!, maxRetries, timeoutMs);
      } catch (err) {
        failed = true;
        throw err;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, texts.length) }, worker));
  return results;
}
