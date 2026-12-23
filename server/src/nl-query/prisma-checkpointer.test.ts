import { describe, it, expect, mock } from 'bun:test';

type Upsert = { create: { checkpointData: any; caseId: string; userId: string } };
const upserts: Upsert[] = [];

mock.module('../lib/db.js', () => ({
  default: { chatThread: { upsert: async (args: Upsert) => void upserts.push(args) } },
}));

const { PrismaCheckpointer } = await import('./prisma-checkpointer.js');

describe('chat memory', () => {
  it('saves a turn although the running config holds functions', async () => {
    const signal = new AbortController().signal;
    await new PrismaCheckpointer().put(
      { signal, callbacks: [{ handleLLMStart: () => undefined }], configurable: { thread_id: 't1', caseId: 'case1', userId: 'u1', signal } },
      { v: 4, id: 'c1', ts: '2026-01-01T00:00:00Z', channel_values: { question: 'who?' }, channel_versions: {}, versions_seen: {} },
      { source: 'input', step: 0, parents: {} },
    );

    const stored = upserts[0]!.create;
    expect(stored.caseId).toBe('case1');
    expect(stored.userId).toBe('u1');
    expect(stored.checkpointData.parentConfig).toEqual({ configurable: { thread_id: 't1' } });
    expect(stored.checkpointData.checkpoint.channel_values).toEqual({ question: 'who?' });
  });
});
