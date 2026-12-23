/** Where no model may be asked, the assistant answers with what the case itself says, and says that it did so. */
import { beforeEach, describe, expect, it, mock } from 'bun:test';
import { MemorySaver } from '@langchain/langgraph';
import * as harness from '../src/lib/llm-harness.js';

type Row = Record<string, any>;
let why: 'NOT_SET_UP' | 'STAYS_INSIDE' | null = 'STAYS_INSIDE';
let modelFails = false;
let writerFails = false;
let fallback = false;
let found: Row[] = [];
let people: Row[] = [];
let facts: Row[] = [];
const askedModel: string[] = [];
const kept: Row[] = [];

const files = [
  { id: 'bill', originalFileName: 'bill.pdf', sha256Hash: 'b', detectedMimeType: 'application/pdf', processingStatus: 'COMPLETED', sourceType: null, firStanding: 'SAID_NOT_FIR' },
  { id: 'fir', originalFileName: 'fir.pdf', sha256Hash: 'f', detectedMimeType: 'application/pdf', processingStatus: 'COMPLETED', sourceType: 'FIR', firStanding: 'FORM' },
];
const passages = [
  { id: 'p-bill', evidenceFileId: 'bill', textSnippet: `${'Terms of sale. '.repeat(30)}The tractor was sold for 85,000 [C9]. ${'Thank you. '.repeat(40)}`, page: 2 },
  { id: 'p-fir', evidenceFileId: 'fir', textSnippet: 'The tractor was taken at night.', page: 1 },
];
const byId = (rows: Row[]) => async ({ where }: Row) => rows.filter((row) => !where.id?.in || where.id.in.includes(row['id']));

mock.module('../src/lib/db.js', () => ({
  default: {
    case: {
      findUniqueOrThrow: async () => ({
        firNumber: '0007', firYear: 2026, offenseType: 'Theft', status: 'OPEN', narrative: 'A tractor was taken from a yard.',
        occurredAt: new Date('2026-12-01T18:30:00Z'), registeredAt: new Date('2026-12-02T04:45:00Z'),
        policeStation: { name: 'Rampur', district: 'Rampur' }, offenceSections: [{ offenceSection: { code: 'BNS-303', title: 'Theft' } }],
        personLinks: [{ role: 'ACCUSED', person: { id: 'p1', fullName: 'Ravi Kumar', aliases: [] } }, { role: 'WITNESS', person: { id: 'p2', fullName: null, aliases: ['Guddu'] } }],
      }),
    },
    // Neither file waits for the FIR answer (OR), and neither is longer than what is read (AND).
    evidenceFile: { findMany: async (query: Row) => (query.where.OR || query.where.AND ? [] : byId(files)(query)) },
    caseNarrativeEmbedding: { findMany: byId(passages) },
    evidencePage: { findMany: async () => [] },
    person: { findMany: async () => people },
  },
}));
mock.module('../src/lib/llm-harness.js', () => ({
  ...harness,
  whyNoModel: async () => why,
  modelIsFallback: () => fallback,
  runTextLlm: async ({ context }: Row) => {
    askedModel.push(context);
    if (writerFails) throw new Error('no credit');
    return 'Not found in this case\'s evidence.';
  },
  runStructuredLlm: async ({ context }: Row) => {
    askedModel.push(context);
    if (modelFails) throw new Error('timed out');
    if (context === 'rag-grounding') return { score: 1, unsupportedSentences: [], reasoning: '', correctedAnswer: 'Not found in this case\'s evidence.' };
    return { intent: 'NARRATIVE', standaloneQuestion: 'q', reasoning: '' };
  },
}));
mock.module('../src/rag/word-search.js', () => ({
  searchWords: (question: string) => (question.includes('tractor') ? ['tractor'] : []),
  findByWords: async (_case: string, words: string[]) => (words.length ? found : []).map(({ id, evidenceFileId, textSnippet }) => ({ chunkId: id, text: textSnippet, metadata: { evidenceFileId }, score: 1 })),
}));
mock.module('../src/rag/retriever.js', () => ({
  checkSmallCaseMode: async () => true, retrieveLookup: async () => [],
  retrieveNarrative: async () => passages.map(({ id, textSnippet }) => ({ chunkId: id, text: textSnippet, metadata: { wholeCase: true }, score: 1 })),
}));
mock.module('../src/memory/context-assembler.js', () => ({ buildContext: async () => ({ context: '', included: 2 }) }));
mock.module('../src/rag/graph-facts.js', () => ({ collectGraphFacts: async (_case: string, _question: string, ids: string[]) => (ids.length ? facts : []) }));
mock.module('../src/nl-query/pending-changes.js', () => ({ savePending: async () => {} }));
mock.module('../src/nl-query/prisma-checkpointer.js', () => ({ PrismaCheckpointer: MemorySaver }));
mock.module('../src/memory/memory-store.js', () => ({
  DefaultMemoryStore: class {
    async getThreadMessages() { return []; }
    async addMessage(_thread: string, _case: string, _user: string, message: Row) { kept.push(message); }
  },
}));

const { submitChatQuery } = await import('../src/rag/workflow.js');
let threads = 0;
const ask = (question: string) => submitChatQuery('case-1', 'officer', question, `thread-${++threads}`, { proposals: 'save' }) as Promise<Row>;

beforeEach(() => {
  [why, modelFails, writerFails, fallback, found, people, facts] = ['STAYS_INSIDE', false, false, false, [], [], []];
  askedModel.length = kept.length = 0;
});

describe('the assistant where no model may be asked', () => {
  it('shows the passages that hold the words of the question, with file and page, and asks no model', async () => {
    found = passages;
    const reply = await ask('Where did the tractor go?');
    const { answer } = reply['results'][0];
    expect(answer).toStartWith('The text of this case may not leave the network, so no AI model was asked');
    expect(answer).toContain('[C1] bill.pdf, page 2: "');
    expect(answer).toContain('The tractor was sold for 85,000');
    expect(answer).toContain('[C2] fir.pdf, page 1, FIR (what the complaint says): "The tractor was taken at night."');
    // Text of a file cannot pass for a source of the answer.
    expect(answer).not.toContain('[C9]');
    expect(reply['sources'].map((source: Row) => [source['label'], source['fileName'], source['page']])).toEqual([['C1', 'bill.pdf', 2], ['C2', 'fir.pdf', 1]]);
    expect(reply).toMatchObject({ mode: 'files', groundednessScore: undefined });
    expect(askedModel).toEqual([]);
    expect(kept.map(({ role }) => role)).toEqual(['user', 'assistant']);
  });

  it('answers a question about the whole case from the case record', async () => {
    const { answer } = (await ask('about this case'))['results'][0];
    for (const part of ['FIR 0007/2026, Rampur', 'BNS-303 Theft', '2 Dec 2026', 'Ravi Kumar (accused)', 'Guddu (witness)', '2 files: 1 FIR, 1 other', 'A tractor was taken from a yard.']) expect(answer).toContain(part);
    expect(answer).not.toContain('No file of this case');
  });

  it('says when no file holds the words, and does not leave the officer with nothing', async () => {
    const { answer } = (await ask('Who bought the tractor?'))['results'][0];
    expect(answer).toContain('No file of this case holds the words of your question');
    expect(answer).toContain('FIR 0007/2026');
  });

  it('says that only the FIR holds it when nothing else does', async () => {
    found = [passages[1]!];
    expect((await ask('Where did the tractor go?'))['results'][0].answer).toContain('Only the FIR says this.');
  });

  it('adds what the link chart holds about a person who is named', async () => {
    found = [passages[0]!];
    people = [{ id: 'p1', fullName: 'Ravi Kumar', aliases: [], caseLinks: [], mentions: [] }];
    facts = [{ text: 'Ravi Kumar is recorded as holding the vehicle UP00AA0000.', evidenceFileId: null }];
    const reply = await ask('Did Ravi Kumar take the tractor?');
    expect(reply['results'][0].answer).toContain('[G1] Ravi Kumar is recorded as holding the vehicle UP00AA0000.');
    expect(reply['sources'].map((source: Row) => source['label'])).toEqual(['C1', 'G1']);
  });

  it('still asks who was meant when a name fits two people', async () => {
    people = ['p1', 'p2'].map((id) => ({ id, fullName: 'Ravi Kumar', aliases: [], caseLinks: [], mentions: [] }));
    expect(await ask('Did Ravi Kumar take the tractor?')).toMatchObject({ clarificationNeeded: expect.stringContaining('2 people') });
  });

  it('says that none is connected, or that it did not reply, and never hides it', async () => {
    why = 'NOT_SET_UP';
    expect((await ask('about this case'))['results'][0].answer).toStartWith('No AI model is connected to this site');
    [why, modelFails] = [null, true];
    const reply = await ask('about this case');
    expect(reply['results'][0].answer).toStartWith('The AI model did not reply');
    expect(reply['mode']).toBe('files');
    expect(askedModel).toEqual(['rag-analyze-query']);
  });
});

describe('a model that is only there to help out', () => {
  beforeEach(() => {
    [why, fallback] = [null, true];
  });

  it('is not asked when the files hold the words, or when the question is about the whole case', async () => {
    found = passages;
    const reply = await ask('Where did the tractor go?');
    expect(reply['results'][0].answer).toStartWith('This is what the case itself says.');
    expect((await ask('about this case'))['results'][0].answer).toContain('FIR 0007/2026');
    expect(askedModel).toEqual([]);
  });

  it('is asked when they do not, and for a change of the chart', async () => {
    expect(await ask('Who bought the tractor?')).toMatchObject({ mode: 'llm', results: [{ answer: "Not found in this case's evidence." }] });
    expect(askedModel).toContain('rag-synthesis');
    askedModel.length = 0;
    found = passages;
    await ask('Link the tractor to its owner');
    expect(askedModel).toContain('rag-analyze-query');
  });

  it('takes no answer with it when it breaks off half way', async () => {
    writerFails = true;
    const reply = await ask('Who bought the tractor?');
    expect(reply['results'][0].answer).toStartWith('The AI model did not reply');
    expect(reply['results'][0].answer).toContain('FIR 0007/2026');
    expect(reply).toMatchObject({ mode: 'files', groundednessScore: undefined });
  });
});
