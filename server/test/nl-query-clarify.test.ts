/** A name that fits several people is asked about, and nothing is looked up until it is answered. */
import { beforeEach, describe, expect, it, mock } from 'bun:test';
import { MemorySaver } from '@langchain/langgraph';

const choices = [{ personId: 'p1', label: 'Ravi Kumar (suspect)' }, { personId: 'p2', label: 'Ravi Kumar (witness)' }];
const asked: string[][] = [];
let intent = 'LOOKUP';
mock.module('../src/rag/analyzer.js', () => ({
  analyzeQuery: async (_q: string, _context: string, _caseId: string, chosen: string[]) => {
    asked.push(chosen);
    const settled = chosen.length > 0;
    return {
      intent, standaloneQuestion: 'q', change: null,
      extractedEntities: settled ? [{ mention: 'Ravi Kumar', personId: chosen[0], picked: 'Ravi Kumar (witness)' }] : [],
      clarificationNeeded: settled ? null : 'Which one did you mean?',
      choices: settled ? [] : choices,
    };
  },
}));
const retrieveNarrative = mock(async () => []);
const collectGraphFacts = mock(async (_caseId: string, _q: string, _people: string[]) => []);
mock.module('../src/rag/retriever.js', () => ({ checkSmallCaseMode: async () => true, retrieveLookup: async () => [], retrieveNarrative }));
mock.module('../src/rag/graph-facts.js', () => ({ collectGraphFacts }));
mock.module('../src/rag/crag.js', () => ({ evaluateRetrieval: async () => ({ grade: 'CORRECT', chunks: [] }) }));
const synthesizeAnswer = mock(async (_question: string) => ({ answer: 'He called once.', citations: {} }));
mock.module('../src/rag/synthesizer.js', () => ({ synthesizeAnswer }));
mock.module('../src/rag/grounding.js', () => ({ checkGroundedness: async (answer: string) => ({ score: 1, correctedAnswer: answer }) }));
mock.module('../src/rag/unread-note.js', () => ({ endWithUnreadNote: async (_caseId: string, answer: string) => answer }));
mock.module('../src/rag/sources.js', () => ({ citedLabels: () => ({}), describeSources: async () => [] }));
mock.module('../src/nl-query/resolve-change.js', () => ({ resolveChange: async () => ({ problem: 'More than one person matches.' }) }));
mock.module('../src/nl-query/pending-changes.js', () => ({ savePending: async () => {} }));
mock.module('../src/nl-query/prisma-checkpointer.js', () => ({ PrismaCheckpointer: MemorySaver }));
mock.module('../src/memory/memory-store.js', () => ({
  DefaultMemoryStore: class {
    async getThreadMessages() {
      return [];
    }
    async addMessage() {}
  },
}));

const { submitChatQuery } = await import('../src/rag/workflow.js');
const ask = (options = {}) => submitChatQuery('case-1', 'insp-1', 'Did Ravi Kumar call?', 'thread-1', options) as Promise<Record<string, any>>;

beforeEach(() => {
  intent = 'LOOKUP';
  asked.length = 0;
  retrieveNarrative.mockClear();
  collectGraphFacts.mockClear();
});

describe('a name that fits several people', () => {
  it('is answered with a question and the people to pick from, before anything is looked up', async () => {
    const reply = await ask();
    expect(reply).toMatchObject({ clarificationNeeded: 'Which one did you mean?', choices, results: [{ answer: 'Which one did you mean?' }] });
    expect(retrieveNarrative).not.toHaveBeenCalled();
    expect(collectGraphFacts).not.toHaveBeenCalled();
  });

  it('is looked up once picked, and the pick is not carried into the next question', async () => {
    await ask();
    const reply = await ask({ chosenPersonIds: ['p2'] });
    expect(reply.clarificationNeeded).toBeUndefined();
    expect(reply.results[0].answer).toBe('He called once.');
    expect(collectGraphFacts.mock.calls[0]![2]).toEqual(['p2']);
    // Whoever writes the answer is told as well: the name alone still fits two people.
    expect(synthesizeAnswer.mock.calls[0]![0]).toBe('Did Ravi Kumar call? "Ravi Kumar" here means Ravi Kumar (witness).');

    expect((await ask()).choices).toEqual(choices);
    expect(asked).toEqual([[], ['p2'], []]);
  });

  it('leaves a requested change to ask its own question', async () => {
    intent = 'WRITE';
    const reply = await ask({ proposals: 'save' });
    expect(reply.results[0].answer).toBe('More than one person matches.');
    expect(reply.clarificationNeeded).toBeUndefined();
  });
});
