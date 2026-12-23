/** A question that asks for a change queues nothing unless the caller may propose it in this chat. */
import { beforeEach, describe, expect, it, mock } from 'bun:test';
import { interrupt, MemorySaver } from '@langchain/langgraph';

const savePending = mock(async () => {});
mock.module('../src/nl-query/pending-changes.js', () => ({ savePending }));
mock.module('../src/nl-query/prisma-checkpointer.js', () => ({ PrismaCheckpointer: MemorySaver }));
mock.module('../src/rag/analyzer.js', () => ({
  analyzeQuery: async () => ({ intent: 'WRITE', standaloneQuestion: 'link them', extractedEntities: [], change: {} }),
}));
mock.module('../src/nl-query/resolve-change.js', () => ({ resolveChange: async () => ({ proposal: { type: 'LinkPersonToPerson' } }) }));
mock.module('../src/nl-query/graph/nodes.js', () => ({
  validateProposal: async () => ({}),
  proposeWrite: async (state: { writeProposal: unknown }) => {
    interrupt({ proposal: state.writeProposal, proposalType: 'LinkPersonToPerson', reasoning: 'r', resolvedNames: {} });
    return {};
  },
  executeWrite: async () => ({}),
  cancelWrite: async () => ({}),
}));
mock.module('../src/rag/retriever.js', () => ({ checkSmallCaseMode: async () => true, retrieveLookup: async () => [], retrieveNarrative: async () => [] }));
mock.module('../src/rag/graph-facts.js', () => ({ collectGraphFacts: async () => [] }));
mock.module('../src/rag/sources.js', () => ({ citedLabels: () => ({}), describeSources: async () => [] }));
mock.module('../src/memory/memory-store.js', () => ({
  DefaultMemoryStore: class {
    async getThreadMessages() {
      return [];
    }
    async addMessage() {}
  },
}));

const { executeAgenticNlQuery, submitChatQuery } = await import('../src/rag/workflow.js');

beforeEach(() => savePending.mockClear());

describe('change requests from a question', () => {
  it('the one-off query queues nothing, and says to use the chat to one who may propose', async () => {
    await expect(executeAgenticNlQuery('case-1', 'insp-1', 'link them', true)).rejects.toMatchObject({ statusCode: 409 });
    expect(savePending).not.toHaveBeenCalled();
  });

  it('refuses a caller who may not propose, and queues nothing', async () => {
    await expect(executeAgenticNlQuery('case-1', 'analyst-1', 'link them', false)).rejects.toMatchObject({ statusCode: 403 });
    await expect(submitChatQuery('case-1', 'viewer-1', 'link them', 'thread-v')).rejects.toMatchObject({ statusCode: 403 });
    expect(savePending).not.toHaveBeenCalled();
  });

  it('queues the change for a caller who may propose it in the chat', async () => {
    const result = await submitChatQuery('case-1', 'insp-1', 'link them', 'thread-i', { proposals: 'save' });
    expect(result).toHaveProperty('pendingApproval');
    expect(savePending).toHaveBeenCalledTimes(1);
  });
});
