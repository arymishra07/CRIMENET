/** A processing job acts on the file that is stored, not on what the job message says about it. */
import { beforeEach, describe, expect, it, mock } from 'bun:test';

const ran: string[] = [];
let kept: 'KEPT' | 'WAITS' | 'DIFFERS' | 'BUSY' = 'KEPT';
mock.module('../evidence/copies/keep-original.js', () => ({ keepOriginal: async () => (ran.push('original'), kept), keptFile: async () => null, isWhatWasReceived: () => true }));
let stored: Record<string, unknown> | null;
mock.module('../lib/db.js', () => ({
  default: {
    evidenceFile: { findUnique: async () => stored, update: async () => void ran.push('status') },
    evidenceStageLog: { create: async () => void ran.push('log') },
  },
}));
for (const kind of ['document', 'tabular', 'image']) {
  mock.module(`./pipelines/${kind}.pipeline.js`, () => ({ [`${kind}Pipeline`]: async () => void ran.push(kind) }));
}
const { processEvidence } = await import('./functions/process-evidence.js');

const step = { run: async (_name: string, work: () => Promise<unknown>) => work() };
const run = (data: Record<string, unknown>) =>
  (processEvidence as any)['fn']({ step, event: { data: { evidenceFileId: 'ev-1', caseId: 'case-1', mimeType: 'text/plain', fileName: 'f', ...data } } });

beforeEach(() => {
  ran.length = 0;
  kept = 'KEPT';
  stored = { caseId: 'case-1', scanStatus: 'CLEAN', importSummary: null, processingStatus: 'PROCESSING' };
});

describe('process-evidence', () => {
  it('processes a file of the case it is stored under', async () => {
    await run({});
    expect(ran).toContain('document');
  });

  it('makes the original before anything reads the file, and reads nothing when that is not what was received', async () => {
    await run({});
    expect(ran.indexOf('original')).toBeLessThan(ran.indexOf('document'));
    ran.length = 0;
    kept = 'DIFFERS';
    expect(await run({})).toEqual({ read: false });
    expect(ran).toEqual(['original']);
    // Another job is at it: this one is tried again.
    kept = 'BUSY';
    await expect(run({})).rejects.toThrow('Another job');
    expect(ran).not.toContain('document');
  });

  it('stops, without a retry, when the message names another case or a file that is not there', async () => {
    await expect(run({ caseId: 'case-2' })).rejects.toMatchObject({ name: 'NonRetriableError' });
    stored = null;
    await expect(run({})).rejects.toMatchObject({ name: 'NonRetriableError' });
    expect(ran).toEqual([]);
  });
});
