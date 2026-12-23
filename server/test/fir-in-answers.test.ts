/** What the assistant says from an FIR: the passage is named as the complaint, and an answer that rests on nothing else says so. */
import { beforeEach, describe, expect, it, mock } from 'bun:test';
import { MemorySaver } from '@langchain/langgraph';
import * as harness from '../src/lib/llm-harness.js';

const ONLY_FIR = 'Only the FIR says this. No evidence in this case has been cited for it.';
const LABEL = 'FIR (what the complaint says)';
const NOT_SAID = 'Not proof yet (it is not settled whether this is an FIR)';
const NO_PROOF = 'Nothing cited here is proof yet: each file is an FIR, or it is not settled whether it is one.';
type Row = Record<string, any>;

const file = (id: string, over: Row = {}) => ({
  id, caseId: 'case-1', originalFileName: `${id}.pdf`, detectedMimeType: 'application/pdf', sha256Hash: id, isTripwire: false, processingStatus: 'COMPLETED', sourceType: null, firStanding: 'SAID_NOT_FIR', ...over,
});
const files = [
  file('fir', { sourceType: 'FIR', firStanding: 'FORM' }), file('bill'), file('looks', { firStanding: 'FORM' }), file('theirs', { sourceType: 'FIR', firStanding: 'SAID_OTHER_MATTER' }),
  file('silent', { firStanding: 'NOT_FORM' }),
];
const passages = [
  { id: 'p-fir', evidenceFileId: 'fir', textSnippet: 'He took 5 lakh rupees.', page: 1, chunkIndex: 0 }, { id: 'p-bill', evidenceFileId: 'bill', textSnippet: 'Total INR 85,000.00', page: 1, chunkIndex: 0 },
  { id: 'p-looks', evidenceFileId: 'looks', textSnippet: 'She saw him run.', page: 1, chunkIndex: 0 }, { id: 'p-theirs', evidenceFileId: 'theirs', textSnippet: 'A bicycle was taken.', page: 1, chunkIndex: 0 },
  { id: 'p-silent', evidenceFileId: 'silent', textSnippet: 'The bag held 5 lakh.', page: 1, chunkIndex: 0 },
];
const picked = (rows: Row[]) => async ({ where }: Row) => rows.filter((row) => (!where.id?.in || where.id.in.includes(row['id'])) && (!where.evidenceFileId?.in || where.evidenceFileId.in.includes(row['evidenceFileId'])));
let offered: string[] = [];
let facts: Array<{ text: string; evidenceFileId: string | null }> = [];
let said = '';
let unread: Array<{ evidenceFileId: string; page: number }> = [];
let checked: ((answer: string) => string) | null = null;
const prompts: Row[] = [];
const kept: Row[] = [];

mock.module('../src/lib/db.js', () => ({
  default: {
    // Every file here was read. The one place that asks for the others gets those with an unread page.
    evidenceFile: { findMany: async (query: Row) => (query.where.AND ? [] : query.where.OR ? files.filter((row) => unread.some(({ evidenceFileId }) => evidenceFileId === row['id'])) : picked(files)(query)) },
    caseNarrativeEmbedding: { findMany: picked(passages) },
    evidencePage: { findMany: async () => unread },
    threadSummary: { findUnique: async () => null },
  },
}));
mock.module('../src/lib/llm-harness.js', () => ({
  ...harness,
  runTextLlm: async (call: Row) => (prompts.push(call), said),
  runStructuredLlm: async (call: Row) => {
    prompts.push(call);
    if (!checked) throw new Error('away');
    return { score: 1, unsupportedSentences: [], reasoning: '', correctedAnswer: checked(call['input'].answer) };
  },
}));
mock.module('../src/rag/analyzer.js', () => ({
  analyzeQuery: async () => ({ intent: 'NARRATIVE', standaloneQuestion: 'q', change: null, extractedEntities: [], clarificationNeeded: null, choices: [] }),
}));
mock.module('../src/rag/retriever.js', () => ({
  checkSmallCaseMode: async () => true, retrieveLookup: async () => [],
  // As one of the searches gives them: without the file they come from.
  retrieveNarrative: async () => offered.map((id) => ({ chunkId: id, text: passages.find((row) => row.id === id)!.textSnippet, metadata: { chunkId: id, wholeCase: true }, score: 1 })),
}));
mock.module('../src/rag/graph-facts.js', () => ({ collectGraphFacts: async () => facts }));
mock.module('../src/nl-query/resolve-change.js', () => ({ resolveChange: async () => ({ problem: 'x' }) }));
mock.module('../src/nl-query/pending-changes.js', () => ({ savePending: async () => {} }));
mock.module('../src/nl-query/prisma-checkpointer.js', () => ({ PrismaCheckpointer: MemorySaver }));
mock.module('../src/memory/memory-store.js', () => ({
  DefaultMemoryStore: class {
    async getThreadMessages() { return []; }
    async searchFacts() { return []; }
    async addMessage(_thread: string, _case: string, _user: string, message: Row) { kept.push(message); }
  },
}));

const { submitChatQuery } = await import('../src/rag/workflow.js');
let threads = 0;
const ask = (answer: string, ...ids: string[]) => {
  [said, offered] = [answer, ids];
  return submitChatQuery('case-1', 'officer', 'How much was taken?', `thread-${++threads}`) as Promise<Row>;
};

beforeEach(() => {
  facts = [];
  unread = [];
  checked = (answer) => answer;
  prompts.length = kept.length = 0;
});

describe('an answer from an FIR', () => {
  it('ends with a sentence of the server when nothing but the FIR was cited, on screen and in the record of the chat', async () => {
    const reply = await ask('He took 5 lakh rupees [C1].', 'p-fir', 'p-bill');
    expect(reply['results'][0].answer).toBe(`He took 5 lakh rupees [C1].\n\n${ONLY_FIR}`);
    expect(kept.at(-1)).toMatchObject({ role: 'assistant', content: `He took 5 lakh rupees [C1].\n\n${ONLY_FIR}`, citations: { C1: 'p-fir' } });
  });

  it('has no such sentence when evidence was cited with it, and not on the word of the model', async () => {
    expect((await ask('He took 5 lakh rupees [C1]. The bill says 85,000 [C2].', 'p-fir', 'p-bill'))['results'][0].answer).not.toContain(ONLY_FIR);
    expect((await ask(`The bill says 85,000 [C1]. ${ONLY_FIR}`, 'p-bill'))['results'][0].answer).toBe('The bill says 85,000 [C1].');
  });

  it('keeps the sentence when the check of the answer is away, or drops it', async () => {
    checked = null;
    expect((await ask('He took 5 lakh rupees [C1].', 'p-fir'))['results'][0].answer).toEndWith(ONLY_FIR);
    checked = (answer) => answer.replace(ONLY_FIR, '');
    expect((await ask('He took 5 lakh rupees [C1].', 'p-fir'))['results'][0].answer).toEndWith(ONLY_FIR);
  });

  it('says both, that only the FIR was cited and that pages of another file could not be read', async () => {
    unread = [{ evidenceFileId: 'bill', page: 2 }, { evidenceFileId: 'bill', page: 3 }];
    expect((await ask('He took 5 lakh rupees [C1].', 'p-fir'))['results'][0].answer)
      .toBe(`He took 5 lakh rupees [C1].\n\n${ONLY_FIR}\n\nNot everything was read, so something can be missing in this answer: bill.pdf (pages 2 to 3 could not be read).`);
  });

  it('says nothing about an answer that cites nothing', async () => {
    expect((await ask("Not found in this case's evidence.", 'p-fir'))['results'][0].answer).toBe("Not found in this case's evidence.");
  });

  it('counts a file that looks like an FIR, one of another matter, and a link of the chart that was read from an FIR in the same way', async () => {
    expect((await ask('She saw him run [C1].', 'p-looks'))['results'][0].answer).toEndWith(ONLY_FIR);
    expect((await ask('A bicycle was taken [C1].', 'p-theirs'))['results'][0].answer).toEndWith(ONLY_FIR);
    facts = [{ text: 'Ravi is mentioned in fir.pdf.', evidenceFileId: 'fir' }];
    expect((await ask('Ravi is named [G1].', 'p-fir'))['results'][0].answer).toEndWith(ONLY_FIR);
    facts = [{ text: 'Ravi called Asha.', evidenceFileId: null }];
    expect((await ask('He took 5 lakh [C1] and called [G1].', 'p-fir'))['results'][0].answer).not.toContain(ONLY_FIR);
  });

  it('does not take a paper for evidence while nobody has said whether it is an FIR', async () => {
    const { results, sources } = await ask('The bag held 5 lakh [C1].', 'p-silent');
    expect(results[0].answer).toBe(`The bag held 5 lakh [C1].\n\n${NO_PROOF}`);
    expect(sources[0].fir).toBe(NOT_SAID);
    expect((await ask('The bag held 5 lakh [C1]. He took it [C2].', 'p-silent', 'p-fir'))['results'][0].answer).toEndWith(NO_PROOF);
    expect((await ask('The bag held 5 lakh [C1]. The bill says 85,000 [C2].', 'p-silent', 'p-bill'))['results'][0].answer).not.toContain(NO_PROOF);
    expect((await ask(`The bill says 85,000 [C1]. ${NO_PROOF}`, 'p-bill'))['results'][0].answer).toBe('The bill says 85,000 [C1].');
  });

  it('is written and checked by a model that was told which passages are the complaint', async () => {
    facts = [{ text: 'Ravi is mentioned in fir.pdf.', evidenceFileId: 'fir' }];
    await ask('He took 5 lakh rupees [C1].', 'p-fir', 'p-bill');
    const [written, verified] = prompts.map(({ input }) => input);
    for (const context of [written.context, verified.context]) {
      expect(context).toContain(`[C1] ${LABEL}\n`);
      expect(context).toContain('[C2]\n');
      expect(context.split(LABEL).length).toBeLessThanOrEqual(3);
    }
    expect(written.graphFacts).toContain(LABEL);
    expect(prompts[0]!['prompt']).toMatch(/FIR/);
  });

  it('shows on each source whether it is the complaint', async () => {
    const { sources } = await ask('He took 5 lakh [C1]. The bill says 85,000 [C2]. She saw him [C3].', 'p-fir', 'p-bill', 'p-looks');
    expect(sources.map((source: Row) => source['fir'])).toEqual([LABEL, null, 'Looks like an FIR (no officer has decided yet)']);
  });
});
