import { beforeEach, describe, expect, mock, test } from 'bun:test';
import { noCopies, workingCopies } from '../../test/helpers/working-copies.js';

let file: { sourceType: string | null; importSummary: unknown };
let statuses: string[] = [];
let bytes = 'Date,Debit\n01/03/2026,500\n';

mock.module('../lib/db.js', () => ({
  default: {
    storedCopy: noCopies,
    evidenceFile: {
      findUnique: async () => ({ caseId: 'c', scanStatus: 'CLEAN', ...file }),
      update: async (args: { data: { processingStatus: string } }) => void statuses.push(args.data.processingStatus),
    },
    evidenceStageLog: { create: async ({ data }: { data: Record<string, unknown> }) => (logged.push(data), { id: 'log' }), update: async () => ({}), findFirst: async () => null },
  },
}));
mock.module('./steps/anchor-original.step.js', () => ({ anchorOriginalStep: async () => {} }));
mock.module('../evidence/copies/working-copy.js', () => workingCopies(() => Buffer.from(bytes)));
let logged: Array<Record<string, unknown>> = [];
/** What the import without an officer comes to. When it takes the rows in, it leaves its summary with the file, as the real one does. */
let done: { taken: true; rows: number } | { taken: false; why: string } = { taken: false, why: 'Say what it holds.' };
mock.module('../importers/import-by-itself.js', () => ({
  IMPORT_STAGE: 'IMPORT',
  importByItself: async () => {
    if (done.taken) file.importSummary = { inserted: done.rows };
    return done;
  },
}));

const { processEvidence } = await import('./functions/process-evidence.js');

const handler = (processEvidence as unknown as {
  fn: (ctx: { event: unknown; step: { run: (name: string, op: () => Promise<unknown>) => Promise<unknown> } }) => Promise<unknown>;
}).fn;

const run = () =>
  handler({
    event: { data: { evidenceFileId: 'ev', caseId: 'c', mimeType: 'text/csv', fileName: 'a.csv' } },
    step: { run: (_name, op) => op() },
  });

beforeEach(() => {
  statuses = [];
  logged = [];
  done = { taken: false, why: 'Say what it holds.' };
});

describe('tabular evidence processing', () => {
  test('a CSV with no source type waits for review instead of failing', async () => {
    file = { sourceType: null, importSummary: null };
    await run();
    expect(statuses).toEqual(['PROCESSING', 'NEEDS_REVIEW']);
  });

  test('what is left to decide is written in the log of the file', async () => {
    file = { sourceType: null, importSummary: null };
    await run();
    expect(logged).toContainEqual(expect.objectContaining({ stage: 'IMPORT', status: 'SKIPPED', error: 'Say what it holds.' }));
  });

  test('a table with nothing open is completed without an officer', async () => {
    file = { sourceType: null, importSummary: null };
    done = { taken: true, rows: 3 };
    await run();
    expect(statuses).toEqual(['PROCESSING', 'COMPLETED']);
    expect(logged.some(({ stage }) => stage === 'IMPORT')).toBe(false);
  });

  test('a classified file is not called completed before anything is imported', async () => {
    file = { sourceType: 'CDR', importSummary: null };
    await run();
    expect(statuses).toEqual(['PROCESSING', 'NEEDS_REVIEW']);
  });

  test('is completed when its rows are already imported', async () => {
    file = { sourceType: 'CDR', importSummary: { inserted: 3 } };
    await run();
    expect(statuses).toEqual(['PROCESSING', 'COMPLETED']);
  });

  test('a file that cannot be opened as a table says so at once', async () => {
    file = { sourceType: null, importSummary: null };
    bytes = 'PK\u0003\u0004 cut off';
    expect(await run().then(() => null, (error: Error) => error.message)).toContain('damaged');
  });
});
