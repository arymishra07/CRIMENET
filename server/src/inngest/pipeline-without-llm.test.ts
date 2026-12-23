/** Processing a document with no embedding provider, and who becomes a person on the case. */
import { describe, expect, it, mock } from 'bun:test';

process.env.LLM_API_KEY = '';
process.env.EMBEDDING_API_KEY = '';
process.env.EMBEDDING_BASE_URL = '';

const logs: Array<Record<string, unknown>> = [];
let entities: Array<{ text: string; normalized: string | null; label: string }> = [];
let resolved: { names: string[]; roles: Map<string, string> } | null = null;
const embed = mock(async () => 0);
const events: Array<Record<string, unknown>> = [];

mock.module('../lib/db.js', () => ({
  default: {
    evidenceStageLog: {
      findFirst: async () => null,
      create: async ({ data }: { data: Record<string, unknown> }) => (logs.push(data), { id: `log-${logs.length}` }),
      update: async () => ({}),
    },
    extractedEntity: {
      findMany: async ({ where }: { where: { label: { in: string[] } } }) =>
        entities.filter((e) => where.label.in.includes(e.label)),
    },
    // The file's own "accused" field is what lets a person be recorded as a suspect.
    caseNarrativeEmbedding: {
      findMany: async () => [{ recognizedFields: { accusedParticulars: { value: 'Ramesh Kumar' } } }],
    },
    evidencePage: { findMany: async () => [{ evidenceFileId: 'ev-1', page: 1, words: [{ text: 'Invoice' }], textCheck: null }] },
    evidenceFile: { updateMany: async ({ data }: { data: { firStanding: string } }) => void order.push(data.firStanding) },
    outboxEvent: { create: async ({ data }: { data: Record<string, unknown> }) => void events.push(data) },
  },
}));
mock.module('../services/entity-resolution.service.js', () => ({
  resolveExtractedPersons: async (names: string[], _case: string, _file: string, roles: Map<string, string>) => {
    resolved = { names, roles };
    return names;
  },
}));
mock.module('../entity-resolution/suggest-matches.service.js', () => ({ suggestMatches: async () => 0 }));
mock.module('../entity-resolution/known-owners.service.js', () => ({ linkKnownOwners: async () => 0 }));
const order: string[] = [];
let faces = () => {};
const read = mock(async () => void order.push('text'));
mock.module('../evidence/pdf-signatures.js', () => ({ checkSignaturesStep: async () => void order.push('signatures') }));
mock.module('./steps/anchor-original.step.js', () => ({ anchorOriginalStep: async () => {} }));
mock.module('./steps/extract-faces.step.js', () => ({ extractFacesStep: async () => faces() }));
mock.module('./steps/read-pages.step.js', () => ({ readPagesStep: async () => void order.push('pages') }));
mock.module('./steps/chunk-and-persist.step.js', () => ({ chunkAndPersistStep: read }));
mock.module('./steps/extract-entities.step.js', () => ({ extractEntitiesStep: async () => {} }));
mock.module('./steps/embed-index.step.js', () => ({ embedAndIndexStep: embed }));

const { documentPipeline } = await import('./pipelines/document.pipeline.js');
const { imagePipeline } = await import('./pipelines/image.pipeline.js');

const step = { run: async (_name: string, run: () => Promise<unknown>) => run() };
const event = { data: { evidenceFileId: 'ev-1', caseId: 'c-1', storageKey: 'k', mimeType: 'application/pdf', fileName: 'f.pdf' } };

describe('document pipeline without an embedding provider', () => {
  it('finishes, and records the search stage as skipped with the reason', async () => {
    await documentPipeline({ event, step });
    expect(embed).not.toHaveBeenCalled();
    const skipped = logs.find((l) => l.stage === 'EMBED_INDEX');
    expect(skipped?.status).toBe('SKIPPED');
    expect(skipped?.error).toContain('LLM_API_KEY');
  });

  it('checks signatures before the text is read, and looks for the FIR form in the text after that', async () => {
    order.length = 0;
    await documentPipeline({ event, step });
    expect(order).toEqual(['signatures', 'pages', 'text', 'NOT_FORM']);
    expect(logs.some((l) => l.stage === 'FIR_CHECK')).toBe(true);
  });

  it('creates people from role labels, keeping the strongest role for a repeated name', async () => {
    entities = [
      { text: 'Ramesh Kumar', normalized: null, label: 'person' },
      { text: 'Ramesh Kumar', normalized: null, label: 'accused' },
      { text: 'Vijay Singh', normalized: null, label: 'complainant' },
      { text: 'Rohini', normalized: null, label: 'location' },
    ];
    await documentPipeline({ event, step });
    expect(resolved!.names.sort()).toEqual(['Ramesh Kumar', 'Vijay Singh']);
    expect(resolved!.roles.get('Ramesh Kumar')).toBe('SUSPECT');
    expect(resolved!.roles.get('Vijay Singh')).toBe('WITNESS');
    expect(events).toEqual([{ topic: 'graph.project', payload: { caseId: 'c-1' } }]);
  });
});

describe('image pipeline', () => {
  const image = (mimeType: string) => ({ data: { ...event.data, mimeType, fileName: 'scan' } });

  it('reads the text of a photographed page', async () => {
    read.mockClear();
    await imagePipeline({ event: image('image/png'), step });
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('keeps the text of the picture when the face service cannot be reached, and still says the step failed', async () => {
    read.mockClear();
    faces = () => {
      throw new Error('Unable to connect');
    };
    await expect(imagePipeline({ event: image('image/png'), step })).rejects.toThrow('Unable to connect');
    faces = () => {};
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('records why text was not read from a format the reader cannot open', async () => {
    read.mockClear();
    logs.length = 0;
    await imagePipeline({ event: image('image/svg+xml'), step });
    expect(read).not.toHaveBeenCalled();
    expect(logs.find((l) => l.stage === 'PERSIST_CHUNKS')?.status).toBe('SKIPPED');
  });
});
