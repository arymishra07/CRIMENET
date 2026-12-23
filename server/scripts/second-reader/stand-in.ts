/**
 * NOT THE PROVIDER. A local stand-in with the shape of its answers, for tests and for trying out the measuring
 * script. What it returns says nothing about how well the real model reads.
 */
export interface StandInAnswer { value?: unknown; text?: string; stop?: string; model?: string; usage?: Partial<Record<'input_tokens' | 'output_tokens' | 'cache_read_input_tokens' | 'cache_creation_input_tokens', number>>; status?: number }

/** One answer of the Messages API, as it would come over the wire. */
export function standInAnswer({ value, text, stop = 'end_turn', model = 'stand-in', usage, status = 200 }: StandInAnswer): Response {
  if (status !== 200) return Response.json({ type: 'error', error: { type: 'api_error', message: 'stand-in' } }, { status });
  return Response.json({
    id: 'msg_stand_in', type: 'message', role: 'assistant', model, stop_reason: stop, stop_sequence: null, stop_details: null,
    content: [{ type: 'thinking', thinking: '', signature: 'x' }, { type: 'text', text: text ?? JSON.stringify(value), citations: null }],
    usage: { input_tokens: 1000, output_tokens: 100, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, ...usage },
  });
}

export interface StandInRequest {
  model: string; max_tokens: number; inference_geo?: string;
  system: Array<{ text: string; cache_control?: unknown }>;
  messages: Array<{ role: string; content: Array<{ type: string; text?: string; source?: { media_type: string; data: string } }> }>;
  output_config: { effort: string; format: { type: string; schema: Record<string, unknown> } };
}

type Printed = Record<string, string | undefined>;
const FIELDS = { total: 'total', invoiceId: 'invoice_number', revision: 'revision', invoiceDate: 'invoice_date', issuer: 'issuer' } as const;
const NOT_THERE = { line: null, quote: null, missing: 'not_there' };

/**
 * Plays the provider for one paper whose content it is told beforehand, which the real one never is. So that every
 * kind of outcome is seen, each fourth answer holds an invented quote and each seventh is a refusal.
 */
export function playedAnswer(request: StandInRequest, number: number, known: { printed: Printed; read: (field: string, text: string) => string | null } | { text: string | null }): StandInAnswer {
  // About what a real one would count: four letters for a token, and a small picture as 500.
  const written = JSON.stringify(request, (key, value: unknown) => (key === 'data' ? 'x'.repeat(2000) : value));
  const tokens = { input_tokens: Math.ceil(written.length / 4), output_tokens: 300 };
  if (number % 7 === 6) return { value: {}, stop: 'refusal', usage: tokens };
  if ('text' in known) {
    const text = number % 4 === 3 ? 'क ख ग' : known.text;
    return { value: { text, missing: text === null ? 'unreadable' : null, instruction_in_document: false }, usage: tokens };
  }
  const lines = request.messages[0]!.content[0]!.text!.split('\n').slice(1, -1).map((line) => line.replace(/^\d+\| /, ''));
  const value: Record<string, unknown> = { instruction_in_document: false };
  for (const [field, name] of Object.entries(FIELDS)) {
    const wanted = known.printed[field];
    const at = lines.flatMap((line, i) => {
      const words = line.split(/\s+/);
      const texts = words.flatMap((_, from) => words.slice(from, from + 6).map((__, more) => words.slice(from, from + more + 1).join(' ')));
      const quote = wanted === undefined ? undefined : texts.find((text) => known.read(field, text) === wanted);
      return quote ? [{ line: i + 1, quote, missing: null }] : [];
    })[0];
    value[name] = at ?? NOT_THERE;
  }
  if (number % 4 === 3) value.total = { line: 1, quote: 'INR 9,99,99,999.00', missing: null };
  return { value, usage: tokens };
}
