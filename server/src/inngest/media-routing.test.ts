/** Which reader a file goes to. A recording never reaches the text readers, and an unknown kind reaches none. */
import { beforeEach, describe, expect, mock, test } from 'bun:test';
import { noCopies } from '../../test/helpers/working-copies.js';

let ran: string[] = [];
const logs: Array<{ stage: string; status: string; error?: string }> = [];
const updates: string[] = [];
let handler: (args: unknown) => Promise<unknown>;

const reader = (name: string) => async () => void ran.push(name);
mock.module('./client.js', () => ({ inngest: { createFunction: (_config: unknown, run: typeof handler) => ((handler = run), {}) } }));
mock.module('./pipelines/document.pipeline.js', () => ({ documentPipeline: reader('document'), textStages: reader('text') }));
mock.module('./pipelines/tabular.pipeline.js', () => ({ tabularPipeline: reader('table') }));
mock.module('./pipelines/image.pipeline.js', () => ({ imagePipeline: reader('image') }));
mock.module('./pipelines/media.pipeline.js', () => ({ mediaPipeline: reader('media') }));
mock.module('../lib/db.js', () => ({
  default: {
    storedCopy: noCopies,
    evidenceFile: {
      findUnique: async () => ({ caseId: 'c-1', scanStatus: 'CLEAN', processingStatus: 'PROCESSING', processingError: null, importSummary: null }),
      update: async ({ data }: { data: { processingStatus: string } }) => void updates.push(data.processingStatus),
    },
    evidenceStageLog: { create: async ({ data }: { data: (typeof logs)[number] }) => void logs.push(data) },
  },
}));

await import('./functions/process-evidence.js');

const read = (mimeType: string) =>
  handler({
    event: { data: { evidenceFileId: 'ev-1', caseId: 'c-1', mimeType, fileName: 'f' } },
    step: { run: async (_name: string, work: () => Promise<unknown>) => work() },
  });

beforeEach(() => {
  ran = [];
  logs.length = 0;
  updates.length = 0;
});

describe('reading a stored file', () => {
  test.each([
    ['video/mp4', 'media'],
    ['audio/wav', 'media'],
    ['image/png', 'image'],
    ['image/svg+xml', 'image'],
    ['text/csv', 'table'],
    ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'table'],
    ['application/pdf', 'document'],
    ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'document'],
    ['text/plain', 'document'],
    ['application/json', 'document'],
  ])('%s goes to the %s reader', async (mimeType, name) => {
    await read(mimeType);
    expect(ran).toEqual([name]);
    expect(logs.at(-1)).toMatchObject({ stage: 'COMPLETE' });
  });

  test.each(['video/x-ivf', 'audio/midi', 'application/zip', 'application/octet-stream'])(
    '%s has no reader: an error that names the kind, and never "finished"',
    async (mimeType) => {
      await expect(read(mimeType)).rejects.toThrow(`no reader for this kind of file (${mimeType})`);
      expect(ran).toEqual([]);
      expect(updates).not.toContain('COMPLETED');
      expect(logs.map((log) => log.stage)).not.toContain('COMPLETE');
    },
  );
});
