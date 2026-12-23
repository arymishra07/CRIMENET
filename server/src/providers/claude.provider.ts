/**
 * The one file that talks to the Anthropic API. It gives the library our own checked `fetch`, no retries (each
 * attempt is counted by us), and an address and key of its own, so that nothing in the environment can turn it
 * elsewhere. Its traces are off: they can hold what was sent. It decides nothing about cases, limits or
 * approvals: see second-reader/ask.ts.
 */
import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { CLAUDE_MODELS, type ClaudeModel } from '../config/claude-models.js';
import { env } from '../env.js';
import { asDocument, INSTRUCTIONS } from '../second-reader/prompt.js';
import type { ReadAnswer, ReadError, Reader, ReadRequest, Region, Usage } from '../second-reader/reader.js';
import { PROVIDER } from '../second-reader/settings.js';
import { AppError } from '../types/app-error.js';
import { safeFetch } from '../utils/fetch.js';

export const CLAUDE_ADDRESS = 'https://api.anthropic.com';
const TIMEOUT_MS = 90_000;
/** What the provider adds around a request that asks for a fixed form, with room to spare. */
const ADDED_TOKENS = 1_500;

const NOTHING: Usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };

/** Dollars for a million tokens are thousands of billionths for one. Work kept in the United States costs a tenth more. */
function price({ input, output, cacheRead, cacheWrite }: Usage, model: string, region: Region): bigint {
  const list = CLAUDE_MODELS[(model in CLAUDE_MODELS ? model : env.CLAUDE_MODEL) as ClaudeModel];
  const nano = input * list.input * 1000 + output * list.output * 1000 + cacheRead * list.cacheRead * 1000 + cacheWrite * list.cacheWrite * 1000;
  return BigInt(Math.ceil(region === 'us' ? nano * 1.1 : nano));
}

/** A picture is counted in squares of 28 pixels. Width and height stand at a fixed place in a PNG. */
const pictureTokens = (png: Buffer) => Math.ceil(png.readUInt32BE(16) / 28) * Math.ceil(png.readUInt32BE(20) / 28);

function contentOf({ document, question }: ReadRequest): Anthropic.ContentBlockParam[] {
  if ('text' in document) return [{ type: 'text', text: asDocument(document.text) }, { type: 'text', text: question }];
  return [
    { type: 'text', text: '<document>' },
    { type: 'image', source: { type: 'base64', media_type: 'image/png', data: document.picture.toString('base64') } },
    { type: 'text', text: '</document>' },
    { type: 'text', text: question },
  ];
}

/** Why the library threw, and whether the provider can have charged for it. */
function failure(error: unknown): ReadAnswer {
  if (error instanceof Anthropic.APIConnectionTimeoutError) return { ok: false, error: 'TIMEOUT', usage: null };
  if (error instanceof Anthropic.APIConnectionError) {
    // Our own check stopped the request before it left.
    const cause = error.cause;
    const stopped = cause instanceof AppError || (cause instanceof Error && cause.message.startsWith('[Egress]'));
    return stopped ? { ok: false, error: 'NOT_SENT', usage: NOTHING } : { ok: false, error: 'BROKEN_OFF', usage: null };
  }
  // Answered with an error status: nothing was read, and nothing is charged.
  if (error instanceof Anthropic.APIError && typeof error.status === 'number') {
    return { ok: false, error: error.status === 429 || error.status >= 500 ? 'BUSY' : 'NOT_ACCEPTED', usage: NOTHING };
  }
  return { ok: false, error: 'WRONG_FORM', usage: null };
}

const STOPPED: Record<string, ReadError> = { refusal: 'REFUSED', max_tokens: 'CUT_OFF', model_context_window_exceeded: 'CUT_OFF' };

export function claudeReader(): Reader {
  // Without a key the library would look for one elsewhere on the machine.
  if (!env.ANTHROPIC_API_KEY) throw new Error('ANTHROPIC_API_KEY is not set');
  const client = new Anthropic({
    apiKey: env.ANTHROPIC_API_KEY, baseURL: CLAUDE_ADDRESS, fetch: safeFetch, maxRetries: 0, timeout: TIMEOUT_MS, logLevel: 'off', openTelemetry: false,
    // Only the case says how sensitive the text is. The library adds headers it finds in the environment.
    defaultHeaders: { 'x-data-classification': null },
  });

  return {
    provider: PROVIDER,
    model: env.CLAUDE_MODEL,
    costOf: price,

    mostItCanCost(request) {
      const { document, question, schema, maxTokens, region } = request;
      const written = INSTRUCTIONS + question + JSON.stringify(zodOutputFormat(schema)) + ('text' in document ? asDocument(document.text) : '');
      // A token is never less than one byte.
      const input = Buffer.byteLength(written) + ADDED_TOKENS + ('picture' in document ? pictureTokens(document.picture) : 0);
      return price({ input: 0, cacheWrite: input, output: maxTokens, cacheRead: 0 }, env.CLAUDE_MODEL, region);
    },

    async read(request) {
      let message: Anthropic.Message;
      try {
        // Not `messages.parse`: it throws on an answer that was cut short and hides why the model stopped.
        message = await client.messages.create({
          model: env.CLAUDE_MODEL,
          max_tokens: request.maxTokens,
          inference_geo: request.region,
          system: [{ type: 'text', text: INSTRUCTIONS, cache_control: { type: 'ephemeral' } }],
          messages: [{ role: 'user', content: contentOf(request) }],
          output_config: { effort: request.effort, format: zodOutputFormat(request.schema) },
        });
      } catch (error) {
        return failure(error);
      }

      const usage: Usage = {
        input: message.usage.input_tokens, output: message.usage.output_tokens,
        cacheRead: message.usage.cache_read_input_tokens ?? 0, cacheWrite: message.usage.cache_creation_input_tokens ?? 0,
      };
      const failed = (error: ReadError): ReadAnswer => ({ ok: false, error, model: message.model, usage });
      if (message.stop_reason !== 'end_turn') return failed(STOPPED[message.stop_reason ?? ''] ?? 'WRONG_FORM');
      const written = message.content.findLast((block) => block.type === 'text')?.text;
      try {
        const parsed = request.schema.safeParse(JSON.parse(written ?? ''));
        return parsed.success ? { ok: true, value: parsed.data, model: message.model, usage } : failed('WRONG_FORM');
      } catch {
        return failed('WRONG_FORM');
      }
    },
  };
}
