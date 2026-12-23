/** A failure that a second try cannot change ends the job at once; a service that is away is asked again. */
import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';

const logs: Array<Record<string, unknown>> = [];
mock.module('../../lib/db.js', () => ({
  default: {
    evidenceStageLog: {
      findFirst: async () => null,
      create: async ({ data }: { data: Record<string, unknown> }) => (logs.push(data), { id: String(logs.length - 1) }),
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => Object.assign(logs[Number(where.id)]!, data),
    },
  },
}));
mock.module('../../env.js', () => ({ env: { DOCUMENT_ANALYSIS_SERVICE_URL: 'http://documents', IN_BOUNDARY_HOSTS: 'documents', INTERNAL_SERVICE_KEY: 'k' } }));
const { runStage } = await import('./run-stage.js');
const { readPdf } = await import('../../parsers/pdf/extract-pages.js');
const { readPicture } = await import('../../parsers/image/chunk-image.js');
const { extractDocText } = await import('../../parsers/doc/extract-doc.js');
const { jsonParser } = await import('../../parsers/json/chunk-json.js');

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const step = { run: (_name: string, work: () => Promise<unknown>) => work() };
const stage = (work: () => Promise<unknown>) => runStage(step, 'PERSIST_CHUNKS', 'ev-1', work).then(() => null, (error: Error) => error);
const originalFetch = global.fetch;
const answer = (status: number, detail: string) => {
  global.fetch = mock(async () => new Response(JSON.stringify({ detail }), { status })) as never;
};

describe('a stage that fails', () => {
  beforeEach(() => void (logs.length = 0));
  afterEach(() => void (global.fetch = originalFetch));

  it.each([
    [422, 'Could not read the PDF: it is damaged or needs a password'],
    [413, 'The PDF has more than 500 pages'],
    [400, 'The PDF password contains characters that cannot be used'],
    [423, 'The PDF is locked with a password'],
  ])('ends at once with a plain reason when the document service answers %d', async (status, detail) => {
    answer(status, detail);
    const error = await stage(() => readPdf(Buffer.from('%PDF')));
    expect(error).toMatchObject({ name: 'NonRetriableError', message: detail });
    expect(logs).toMatchObject([{ status: 'ERROR', error: detail }]);
  });

  it('ends at once for an old Word file that is locked', async () => {
    answer(422, 'The document is locked with a password. Save it without a password and upload it again');
    expect(await stage(() => extractDocText(Buffer.from('x'), 'application/msword'))).toMatchObject({ name: 'NonRetriableError', message: expect.stringContaining('locked with a password') });
  });

  it('ends at once for a picture that cannot be opened', async () => {
    answer(400, 'Could not process image');
    expect(await stage(() => readPicture(Buffer.from('x'), 'image/png'))).toMatchObject({ name: 'NonRetriableError', message: 'Could not process image' });
  });

  it.each([500, 503, 504, 401])('is tried again when the document service answers %d', async (status) => {
    answer(status, 'away');
    expect((await stage(() => readPdf(Buffer.from('%PDF'))))!.name).not.toBe('NonRetriableError');
    expect((await stage(() => readPicture(Buffer.from('x'), 'image/png')))!.name).not.toBe('NonRetriableError');
  });

  it('is tried again when nobody answers', async () => {
    global.fetch = mock(async () => { throw new TypeError('Unable to connect'); }) as never;
    expect((await stage(() => readPdf(Buffer.from('%PDF'))))!.name).not.toBe('NonRetriableError');
  });

  it.each([
    ['a damaged Word file', () => extractDocText(Buffer.from('no zip at all'), DOCX), /Word file is damaged or locked/],
    ['a JSON file that is none', () => jsonParser.parse(Buffer.from('{'), { fileName: 'chat.json' }), /not valid JSON/],
  ])('ends at once for %s', async (_what, work, message) => {
    const error = await stage(work);
    expect(error).toMatchObject({ name: 'NonRetriableError' });
    expect(error!.message).toMatch(message);
  });
});
