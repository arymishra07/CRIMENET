/** Reading files on a small computer, where the names and the face service are not started. */
import { afterAll, beforeEach, describe, expect, it, mock } from 'bun:test';

process.env.LLM_API_KEY = '';
process.env.EMBEDDING_API_KEY = '';
process.env.EMBEDDING_BASE_URL = '';

const logs: Array<Record<string, unknown>> = [];
const ran: string[] = [];
const note = (name: string) => async () => void ran.push(name);

mock.module('../lib/db.js', () => ({
  default: {
    evidenceStageLog: {
      findFirst: async () => null,
      create: async ({ data }: { data: Record<string, unknown> }) => (logs.push(data), { id: `log-${logs.length}` }),
      update: async () => ({}),
    },
  },
}));
mock.module('../evidence/pdf-signatures.js', () => ({ checkSignaturesStep: note('signatures') }));
mock.module('../evidence/fir-check.js', () => ({ checkForFir: note('fir check') }));
mock.module('./steps/anchor-original.step.js', () => ({ anchorOriginalStep: note('ledger') }));
mock.module('./steps/extract-faces.step.js', () => ({ extractFacesStep: note('faces') }));
mock.module('./steps/read-pages.step.js', () => ({ readPagesStep: note('pages') }));
mock.module('./steps/chunk-and-persist.step.js', () => ({ chunkAndPersistStep: note('text') }));
mock.module('./steps/extract-entities.step.js', () => ({ extractEntitiesStep: note('names') }));
mock.module('./steps/link-entities.step.js', () => ({ linkEntitiesStep: note('links') }));
mock.module('./steps/embed-index.step.js', () => ({ embedAndIndexStep: note('search') }));

const { env } = await import('../env.js');
const { NOT_STARTED, isStarted } = await import('../config/optional-parts.js');
const { documentPipeline } = await import('./pipelines/document.pipeline.js');
const { imagePipeline } = await import('./pipelines/image.pipeline.js');
const { extractEntitiesAndRelations } = await import('../nlp/ner-client.service.js');
const { detectAndEmbed } = await import('../face-recognition/face-service.client.js');
const { readinessInput } = await import('../health/probes.js');

const settings = env as { OPTIONAL_PARTS?: string };
const before = settings.OPTIONAL_PARTS;
const step = { run: async (_name: string, run: () => Promise<unknown>) => run() };
const event = (mimeType: string) => ({ data: { evidenceFileId: 'ev-1', caseId: 'c-1', storageKey: 'k', mimeType, fileName: 'f' } });
const of = (stage: string) => logs.find((log) => log.stage === stage);

beforeEach(() => {
  logs.length = 0;
  ran.length = 0;
  settings.OPTIONAL_PARTS = 'none';
});
afterAll(() => { settings.OPTIONAL_PARTS = before; });

describe('a part that is not started', () => {
  it('is known from the setting; without the setting everything is there', () => {
    for (const OPTIONAL_PARTS of [undefined, '']) for (const part of ['names', 'faces', 'recorder'] as const) expect(isStarted({ OPTIONAL_PARTS }, part)).toBe(true);
    expect(isStarted({ OPTIONAL_PARTS: 'faces, names' }, 'names')).toBe(true);
    expect(isStarted({ OPTIONAL_PARTS: 'faces' }, 'names')).toBe(false);
    expect(isStarted({ OPTIONAL_PARTS: 'none' }, 'names')).toBe(false);
    expect(isStarted({ OPTIONAL_PARTS: '*' }, 'recorder')).toBe(true);
  });

  it('leaves the rest of a document readable and says that names were not looked for', async () => {
    await documentPipeline({ event: event('application/pdf'), step });
    expect(ran).toEqual(['ledger', 'signatures', 'pages', 'text', 'fir check', 'links']);
    expect(of('ANALYZE')).toMatchObject({ status: 'SKIPPED', error: NOT_STARTED.names });
  });

  it('still reads the text of a photo and says that faces were not looked for', async () => {
    await imagePipeline({ event: event('image/png'), step });
    expect(ran).toEqual(['ledger', 'text', 'fir check', 'links']);
    expect(of('FACES')).toMatchObject({ status: 'SKIPPED', error: NOT_STARTED.faces });
  });

  it('is used again as soon as it is started', async () => {
    settings.OPTIONAL_PARTS = 'names,faces';
    await imagePipeline({ event: event('image/png'), step });
    expect(ran).toEqual(['ledger', 'text', 'fir check', 'names', 'links', 'faces']);
    expect(of('FACES')?.status).toBe('RUNNING');
  });

  it('refuses a direct request at once, with the reason and without a call', async () => {
    const asked = mock(async () => new Response('{}'));
    const real = globalThis.fetch;
    globalThis.fetch = asked as unknown as typeof fetch;
    try {
      expect(await extractEntitiesAndRelations(['text']).catch((error: Error) => error.message)).toBe(NOT_STARTED.names);
      expect(await detectAndEmbed(Buffer.from('x'), 'a.png', 'image/png').catch((error: Error) => error.message)).toBe(NOT_STARTED.faces);
      expect(asked).not.toHaveBeenCalled();
    } finally {
      globalThis.fetch = real;
    }
  });

  it('does not make the server unready, and the readiness page names it', async () => {
    const small = readinessInput();
    expect(Object.keys(small.services)).not.toContain('ner');
    expect(Object.keys(small.services)).not.toContain('face');
    expect(await small.notes!.names!()).toBe('not started on this computer');
    expect(await small.notes!.direct_changes!()).toBe(NOT_STARTED.recorder);
    settings.OPTIONAL_PARTS = undefined;
    const whole = readinessInput();
    expect(Object.keys(whole.services)).toEqual(expect.arrayContaining(['ner', 'face']));
    expect(Object.keys(whole.notes!)).toEqual(['direct_changes']);
  });
});
