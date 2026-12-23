import { expect, it, mock } from 'bun:test';

const tried: string[] = [];
mock.module('../ledger/evidence-anchoring.service.js', () => ({
  filesToAnchor: async () => ['a', 'refused', 'b'].map((id) => ({ id, sha256Hash: `hash of ${id}` })),
  retryEvidenceAnchor: async (id: string, hash: string) => {
    tried.push(`${id}: ${hash}`);
    if (id === 'refused') throw new Error('not taken');
    return 'anchored';
  },
}));
const { anchorWaitingFiles } = await import('./ledger-anchor-retry.js');

it('tries every waiting file, also after one the ledger refuses', async () => {
  const run = (anchorWaitingFiles as unknown as { fn: (context: object) => Promise<unknown> }).fn;
  const result = await run({ step: { run: async (_: string, work: () => unknown) => work() } });
  expect(result).toEqual({ waiting: 3, recorded: 2 });
  expect(tried).toEqual(['a: hash of a', 'refused: hash of refused', 'b: hash of b']);
});
