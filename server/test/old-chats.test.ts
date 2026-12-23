/** After two days a chat can no longer be continued where it stopped. What was asked and answered stays with the case. */
import { expect, it, mock } from 'bun:test';

type Change = { where: Record<string, unknown>; data: Record<string, unknown> };
const changed: Change[] = [];
let deleted = 0;
mock.module('../src/lib/db.js', () => ({
  default: {
    case: { findMany: async () => [{ id: 'held-case' }] },
    chatThread: {
      deleteMany: async () => ({ count: ++deleted }),
      updateMany: async (change: Change) => (changed.push(change), { count: 2 }),
    },
  },
}));
type Job = (input: { step: { run: (name: string, work: () => Promise<unknown>) => Promise<unknown> } }) => Promise<unknown>;
mock.module('../src/inngest/client.js', () => ({ inngest: { createFunction: (_options: unknown, job: Job) => job } }));
const job = (await import('../src/inngest/functions/cleanup-expired-threads.js')).cleanupExpiredThreads as unknown as Job;

it('clears only the saved working state, deletes no chat, and leaves a case under legal hold alone', async () => {
  expect(await job({ step: { run: (_name, work) => work() } })).toEqual({ cleared: 2 });
  expect(deleted).toBe(0);
  expect(changed).toHaveLength(1);
  expect(Object.keys(changed[0]!.data)).toEqual(['checkpointData']);
  expect(changed[0]!.where).toMatchObject({ caseId: { notIn: ['held-case'] } });
});
