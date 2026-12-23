import { describe, it, expect, mock, beforeEach } from 'bun:test';
import { DefaultMemoryStore } from './memory-store.js';

// Mock dependencies
mock.module('../providers/embedding.provider.js', () => ({
  OpenAIEmbeddingProvider: class {
    async embed(texts: string[]) {
      return texts.map(() => Array(1536).fill(0.1));
    }
  }
}));

mock.module('@pinecone-database/pinecone', () => ({
  Pinecone: class {
    index() {
      return {
        namespace: () => ({
          upsert: mock(async () => {}),
          query: mock(async () => ({ matches: [] }))
        })
      };
    }
  }
}));

const mockDb = {
  chatThread: {
    upsert: mock(async () => ({})),
    findMany: mock(async () => ([])),
    findUnique: mock(async () => ({ id: 'thread-1', userId: 'user-1' })),
    update: mock(async () => ({}))
  },
  chatMessage: {
    create: mock(async () => ({})),
    findMany: mock(async () => ([]))
  },
  caseFact: {
    findFirst: mock(async () => null),
    create: mock(async (args: any) => ({ id: 'fact-1', ...args.data })),
    findUnique: mock(async () => ({ id: 'fact-1', status: 'PROPOSED' })),
    update: mock(async () => ({}))
  }
};
mock.module('../lib/db.js', () => ({ default: mockDb }));

describe('DefaultMemoryStore', () => {
  let store: DefaultMemoryStore;
  
  beforeEach(() => {
    store = new DefaultMemoryStore();
  });

  it('adds a message and upserts thread', async () => {
    await store.addMessage('thread-1', 'case-1', 'user-1', { role: 'user', content: 'test message' });
    expect(mockDb.chatThread.upsert).toHaveBeenCalled();
    expect(mockDb.chatMessage.create).toHaveBeenCalled();
  });

  it('adds a fact and vectorises it', async () => {
    const fact = await store.addFact('case-1', 'user-1', {
      kind: 'FACT',
      content: 'John was at the scene',
      sourceType: 'AGENT_INFERENCE',
      sourceRef: {}
    });
    
    expect(mockDb.caseFact.create).toHaveBeenCalled();
    expect(fact.status).toBe('PROPOSED');
  });

  it('archives a thread', async () => {
    await store.archiveThread('thread-1', 'user-1');
    expect(mockDb.chatThread.update).toHaveBeenCalled();
  });
});
