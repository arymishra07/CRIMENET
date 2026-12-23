/** A long PDF is read in parts: nothing is lost or doubled, a restart goes on, and a bad page costs that page only. */
import { beforeEach, describe, expect, it, mock } from 'bun:test';
import { createHash } from 'node:crypto';
import { otherBytes, workingCopies } from '../../../test/helpers/working-copies.js';

const bytes = Buffer.from('%PDF invented');
const sha = createHash('sha256').update(bytes).digest('hex');
type Row = { evidenceFileId: string; sha256: string; reader: string; page: number; totalPages: number; reading: Record<string, unknown> };
let kept: Row[] = [];
let stored = bytes;
let logs: Array<Record<string, any>> = [];
let final: { pages: Array<Record<string, any>>; pageCount?: number; status?: string; artifacts: Record<string, string>; chunks: Array<Record<string, unknown>> };

const matches = (row: Row, where: any): boolean => Object.entries(where).every(([key, wanted]: [string, any]) =>
  key === 'OR' ? wanted.some((one: any) => matches(row, one))
    : key === 'reading' ? row.reading[wanted.path[0]] === wanted.equals
      : wanted?.not !== undefined ? row[key as keyof Row] !== wanted.not : row[key as keyof Row] === wanted);

mock.module('../../lib/db.js', () => ({
  default: {
    evidenceFile: {
      findUnique: async () => ({ id: 'ev', storageKey: 'k', sha256Hash: sha, pageCount: final.pageCount ?? null }),
      findUniqueOrThrow: async () => ({ id: 'ev', storageKey: 'k', sha256Hash: sha, pageCount: final.pageCount ?? null }),
      update: async ({ data }: any) => void (data.pageCount ? (final.pageCount = data.pageCount) : (final.status = data.processingStatus)),
    },
    evidencePageReading: {
      findMany: async ({ where }: any) => structuredClone(kept.filter((row) => matches(row, where))),
      count: async ({ where }: any) => kept.filter((row) => matches(row, where)).length,
      deleteMany: async ({ where }: any) => void (kept = kept.filter((row) => !matches(row, where))),
      createMany: async ({ data }: any) => void kept.push(...data.filter((row: Row) => !kept.some((other) => other.page === row.page))),
    },
    evidencePage: { deleteMany: async () => void (final.pages = []), createMany: async ({ data }: any) => void (final.pages = data) },
    evidenceStageLog: {
      create: async ({ data }: any) => (logs.push(data), { id: String(logs.length - 1) }),
      update: async ({ where, data }: any) => Object.assign(logs[Number(where.id)]!, data),
      findUniqueOrThrow: async ({ where }: any) => logs[Number(where.id)],
    },
    caseNarrativeEmbedding: { findMany: async () => [] },
  },
}));
mock.module('../../env.js', () => ({ env: { DOCUMENT_ANALYSIS_SERVICE_URL: 'http://documents', IN_BOUNDARY_HOSTS: 'documents', INTERNAL_SERVICE_KEY: 'k' } }));
mock.module('../client.js', () => ({ inngest: { createFunction: (_options: unknown, run: unknown) => run } }));
mock.module('../../evidence/copies/working-copy.js', () => workingCopies(() => (stored === bytes ? stored : otherBytes())));
mock.module('../../utils/artifact.js', () => ({ createAndAnchorArtifact: async (_id: string, kind: string, text: string) => void (final.artifacts[kind] = text) }));
mock.module('../../repositories/narrative-embedding.repository.js', () => ({
  batchCreateNarrativeEmbeddings: async (rows: any[]) => void (final.chunks = rows.map(({ id: _id, ...row }) => row)),
}));
mock.module('../../providers/embedding.provider.js', () => ({ computeContentHash: (value: string) => `h:${value}` }));

const { readAllPages } = await import('./read-pages.step.js');
const { chunkAndPersistStep } = await import('./chunk-and-persist.step.js');
const { readPdf } = await import('../../parsers/pdf/extract-pages.js');
const { usePdf } = await import('../../parsers/pdf/chunk-pages.js');

const line = (text: string, top: number) => text.split(' ').map((word, at) => ({ text: word, x0: 60 + at * 60, top, x1: 110 + at * 60, bottom: top + 12 }));
/** Page 20 ends in the middle of a sentence and of a table that page 21 goes on with; page 41 holds the total. */
function page(pageNumber: number) {
  const text = pageNumber === 20 ? 'The van was seen at the' : pageNumber === 21 ? 'canal office at nine' : pageNumber === 41 ? 'Grand total INR 1,86,450.00' : `Paid ${pageNumber * 731}.50 on 14/03/2026`;
  const words = line(text, 100);
  const tables = pageNumber === 20 || pageNumber === 21 ? [[['Date', 'Amount'], [`${pageNumber}/03/2026`, `${pageNumber}00.00`]]] : [];
  const reading = { text, tables, words };
  return { pageNumber, text, tables, pageClass: 'text', confidence: null, width: 595, height: 842, rotation: 0, words, fileReading: reading, pictureReading: reading, notCompared: null };
}
const unread = (pageNumber: number) => {
  const nothing = { text: '', tables: [], words: [] };
  return { ...page(pageNumber), ...nothing, width: 0, height: 0, fileReading: nothing, pictureReading: null, notCompared: 'not_read' };
};

let total = 45;
let asked: number[][] = [];
/** What the document service does with a part; it leaves out pages, or fails. */
let service: (first: number, last: number) => Response | object;
const usual = (first: number, last: number) => ({
  totalPages: total, sha256: sha, seconds: 30, pages: Array.from({ length: Math.min(last, total) - first + 1 }, (_, at) => page(first + at)),
});
globalThis.fetch = (async (_url: string, { body }: { body: FormData }) => {
  const [first, last] = [Number(body.get('first_page')), Number(body.get('last_page'))];
  asked.push([first, last]);
  const answer = service(first, last);
  return answer instanceof Response ? answer : Response.json(answer);
}) as never;

/** Like the job runner: what a step gave is kept, and a failed step is tried again up to four times. */
function runner(done = new Map<string, unknown>()) {
  const step = {
    run: async (name: string, work: () => Promise<unknown>) => {
      if (done.has(name)) return done.get(name);
      for (let attempt = 1; ; attempt += 1) {
        try {
          const result = JSON.parse(JSON.stringify((await work()) ?? null));
          done.set(name, result);
          return result;
        } catch (error) {
          if (attempt === 4) throw error;
        }
      }
    },
  };
  return step;
}
const read = (step = runner()) => readAllPages({ step, evidenceFileId: 'ev' });
const use = () => chunkAndPersistStep({ evidenceFileId: 'ev', caseId: 'c', fileName: 'a.pdf', mimeType: 'application/pdf' });

beforeEach(() => {
  kept = []; logs = []; asked = []; total = 45; stored = bytes; service = usual;
  final = { pages: [], artifacts: {}, chunks: [] };
});

describe('reading a long PDF in parts', () => {
  it('asks for every page once and stores the same as one reading of the whole file', async () => {
    expect(await read()).toEqual({ unread: 0 });
    expect(asked).toEqual([[1, 20], [21, 40], [41, 45]]);
    await use();
    const inParts = structuredClone(final);

    final = { pages: [], artifacts: {}, chunks: [] };
    const whole = await usePdf({ ...(await readPdf(bytes)) }, { fileName: 'a.pdf', mimeType: 'application/pdf', sourceId: 'ev' } as never);
    expect(inParts.pages).toEqual(final.pages);
    expect(inParts.pages.map((row) => row.page)).toEqual(Array.from({ length: 45 }, (_, at) => at + 1));
    expect(inParts.artifacts).toEqual(final.artifacts);
    expect(inParts.pageCount).toBe(45);
    expect(inParts.chunks.map(({ textSnippet, page }) => [textSnippet, page])).toEqual(whole.map(({ text, metadata }) => [text, metadata.page]));
    expect(inParts.artifacts.OCR_TEXT).toContain('seen at the\n\ncanal office at nine');
    expect(JSON.parse(inParts.artifacts.TABLE_JSON!)).toHaveLength(2);
  });

  it('keeps no copy of the pages once they are used', async () => {
    await read();
    expect(kept).toHaveLength(45);
    await use();
    expect(kept).toEqual([]);
  });

  it('writes down how far it is', async () => {
    const seen: unknown[] = [];
    service = (first, last) => (seen.push(structuredClone(logs[0]!.metrics)), usual(first, last));
    await read();
    expect(seen).toEqual([undefined, { done: 20, total: 45 }, { done: 40, total: 45 }]);
    expect(logs).toMatchObject([{ stage: 'READ_PAGES', status: 'COMPLETED', metrics: { done: 45, total: 45 } }]);
  });

  it('asks again only for what did not fit into the time of one part', async () => {
    service = (first, last) => ({ ...usual(first, last), pages: [page(first), page(first + 1)].filter((one) => one.pageNumber <= total && one.pageNumber <= last) });
    total = 5;
    expect(await read()).toEqual({ unread: 0 });
    expect(asked).toEqual([[1, 20], [3, 5], [5, 5]]);
    expect(kept.map((row) => row.page)).toEqual([1, 2, 3, 4, 5]);
  });

  it('goes on where it stopped after a restart', async () => {
    service = (first, last) => (first === 21 ? new Response('away', { status: 503 }) : usual(first, last));
    await expect(read()).rejects.toThrow('Document analysis failed: 503');
    expect(asked).toEqual([[1, 20], [21, 40], [21, 40], [21, 40], [21, 40]]);
    expect(logs[0]).toMatchObject({ status: 'ERROR', metrics: { done: 20, total: 45 } });

    asked = []; service = usual;
    expect(await read()).toEqual({ unread: 0 });
    expect(asked).toEqual([[21, 40], [41, 45]]);
    await use();
    expect(final.pages).toHaveLength(45);
  });

  it('does not double a part that is done twice', async () => {
    const step = { run: async (_name: string, work: () => Promise<unknown>) => (await work(), work()) };
    total = 8;
    await readAllPages({ step: step as never, evidenceFileId: 'ev' });
    expect(kept.map((row) => row.page)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it('names a page nobody could read, keeps the others, and tries it again on the next start', async () => {
    service = (first, last) => ({ ...usual(first, last), pages: usual(first, last).pages.map((one) => (one.pageNumber === 33 ? unread(33) : one)) });
    expect(await read()).toEqual({ unread: 1 });
    expect(logs[0]).toMatchObject({ status: 'ERROR', error: '1 of 45 pages could not be read. The other pages were.' });

    asked = []; service = usual;
    const before = structuredClone(kept);
    expect(await read()).toEqual({ unread: 0 });
    expect(asked).toEqual([[33, 33]]);

    kept = before;
    await use();
    expect(final.pages).toHaveLength(45);
    expect(final.pages[32]).toMatchObject({ page: 33, words: [], textCheck: { notCompared: 'not_read' } });
    expect(final.status).toBe('NEEDS_REVIEW');
  });

  it('says that a longer file was read up to a certain page only, and keeps its true number of pages', async () => {
    service = (first, last) => ({ ...usual(first, last), pagesInFile: 62 });
    expect(await read()).toEqual({ unread: 0 });
    expect(logs[0]).toMatchObject({ status: 'ERROR', error: 'The file has 62 pages. Only the first 45 were read.' });
    await use();
    expect([final.pages.length, final.pageCount, final.status]).toEqual([45, 62, 'NEEDS_REVIEW']);
  });

  it('ends after a bounded time and says which pages were left', async () => {
    service = (first, last) => ({ ...usual(first, last), seconds: 2000 });
    expect(await read()).toEqual({ unread: 5 });
    await use();
    expect(final.pages.filter((row) => row.textCheck.notCompared === 'not_read').map((row) => row.page)).toEqual([41, 42, 43, 44, 45]);
  });

  it('reads the pages of other bytes again', async () => {
    await read();
    kept = kept.map((row) => ({ ...row, sha256: 'other' }));
    asked = [];
    await read();
    expect(asked).toHaveLength(3);
    expect(kept.every((row) => row.sha256 === sha)).toBe(true);
  });

  it('stops when the stored bytes are not the recorded ones, or the answer is about others', async () => {
    stored = Buffer.from('%PDF changed');
    expect(await read()).toEqual({ refusal: 'The stored file no longer matches the fingerprint taken when it was received, so it was not read.' });
    expect(asked).toEqual([]);

    stored = bytes;
    service = (first, last) => ({ ...usual(first, last), sha256: 'other' });
    await expect(read()).rejects.toThrow('other bytes');
    expect(kept).toEqual([]);
  });

  it('passes on the reason of a damaged or locked file at once', async () => {
    service = () => Response.json({ detail: 'Could not read the PDF: it is damaged or needs a password' }, { status: 422 });
    expect(await read()).toEqual({ refusal: 'Could not read the PDF: it is damaged or needs a password' });
    expect(asked).toHaveLength(1);
    expect(logs[0]).toMatchObject({ status: 'ERROR', error: 'Could not read the PDF: it is damaged or needs a password' });
  });

  it('reads a file whose font gives letters the database cannot hold', async () => {
    total = 1;
    service = () => ({ ...usual(1, 1), pages: [{ ...page(1), text: 'a\0b \ud800c' }] });
    await read();
    expect(kept[0]!.reading.text).toBe('a\ufffdb \ufffdc');
  });
});
