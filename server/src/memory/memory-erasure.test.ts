import { beforeEach, describe, expect, it, mock } from 'bun:test';

let status = 'OPEN';
let legalHold = false;
let done: string[] = [];
let threadData: Record<string, unknown> = {};

mock.module('../lib/db.js', () => ({
  default: {
    chatThread: {
      findUnique: async () => ({ id: 't1', userId: 'u1', caseId: 'c1', messages: [{ content: 'Who called Ramesh?' }] }),
      update: async ({ data }: { data: Record<string, unknown> }) => {
        threadData = data;
        done.push('thread');
      },
    },
    case: { findUnique: async () => ({ status, legalHold }) },
    chatMessage: { updateMany: async () => done.push('messages') },
    threadSummary: { deleteMany: async () => done.push('summary') },
    $transaction: async (steps: Promise<unknown>[]) => Promise.all(steps),
  },
}));
mock.module('../audit/audit.service.js', () => ({ logAuditAction: async () => done.push('audit') }));

const { eraseThread } = await import('./memory-erasure.service.js');

describe('erasing a chat', () => {
  beforeEach(() => {
    status = 'OPEN';
    legalHold = false;
    done = [];
    threadData = {};
  });

  it('records it first, then clears every copy of what was said', async () => {
    await eraseThread('t1', 'u1');
    expect(done[0]).toBe('audit');
    expect(done.slice(1).sort()).toEqual(['messages', 'summary', 'thread']);
    expect(Object.keys(threadData).sort()).toEqual(['checkpointData', 'metadata', 'pendingChange', 'title']);
  });

  it('changes nothing on a closed case', async () => {
    status = 'CLOSED';
    await expect(eraseThread('t1', 'u1')).rejects.toThrow('closed case');
    expect(done).toEqual([]);
  });

  it('changes nothing on a case under legal hold', async () => {
    legalHold = true;
    await expect(eraseThread('t1', 'u1')).rejects.toThrow('legal hold');
    expect(done).toEqual([]);
  });
});
