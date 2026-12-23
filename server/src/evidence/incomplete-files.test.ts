/** A page that nobody could read, or that was not compared: no check of the file may answer as if it were whole. All files invented. */
import { beforeEach, describe, expect, it, mock } from 'bun:test';
import documents from '../../test/fixtures/finance/read-documents.json';

type Page = { evidenceFileId: string; page: number; width: number; height: number; rotation: number; words: unknown[]; textCheck: Record<string, unknown> | null };
let pages: Page[] = [];
let files: Array<Record<string, any>> = [];
let texts: Record<string, string> = {};
let recorded: Array<{ relationships?: any[]; findings?: any[] }> = [];
let references: any[] = [];
const compared = { notCompared: null, same: 3, values: [] };

const row = (id: string, more: object = {}) => ({
  id, caseId: 'case-1', originalFileName: `${id}.pdf`, detectedMimeType: 'application/pdf', pageCount: pages.filter((page) => page.evidenceFileId === id).length, storageKey: id,
  sizeBytes: 1n, sha256Hash: 'aa', scanStatus: 'CLEAN', scanEngine: 'x', processingStatus: 'COMPLETED', sourceType: null, firStanding: 'SAID_NOT_FIR', uploadedAt: new Date(2026, 0, files.length + 1), isTripwire: false, version: null, ...more,
});
const isUnread = ({ textCheck }: Page) => ['not_read', 'unreadable'].includes(textCheck?.notCompared as string);

mock.module('../lib/db.js', () => ({
  default: {
    evidenceFile: {
      findFirst: async ({ where }: any) => files.find(({ id }) => id === where.id) ?? null,
      findMany: async ({ where }: any) => where.AND ? files.filter(({ pageCount }) => pageCount > 500).map((file) => ({ ...file, pages: pages.filter(({ evidenceFileId }) => evidenceFileId === file.id).slice(-1) }))
        : files.filter(({ id, processingStatus }) => !where.OR || where.OR[0].id.in.includes(id) || where.OR[1].processingStatus.in.includes(processingStatus)),
    },
    evidencePage: {
      findMany: async ({ where }: any) => (where.OR ? pages.filter(isUnread) : pages.filter(({ evidenceFileId }) => evidenceFileId === where.evidenceFileId)),
    },
    caseNarrativeEmbedding: {
      findMany: async ({ where }: any) => (where.evidenceFileId.in as string[]).flatMap((id) => (texts[id] ? [{ evidenceFileId: id, textSnippet: texts[id] }] : [])),
      findFirst: async () => ({ recognizedFields: { contents: { value: 'He took the phone.' } } }),
    },
    claim: { findMany: async () => [] },
    observation: { findMany: async () => [] },
    checkRun: { findMany: async ({ where }: any) => (where.method === 'near-copies' ? files.map(({ id }) => ({ topic: `copies:${id}` })) : references), findUniqueOrThrow: async () => ({ methodVersion: '1' }) },
    sourceRelationship: { findMany: async () => [] },
  },
}));
mock.module('../provenance/check-run.service.js', () => ({
  currentRun: async () => null,
  recordRun: async (_run: unknown, result: any) => (recorded.push(result), { id: 'run-1', replayed: false }),
}));
mock.module('./pdf-signatures.js', () => ({ signaturesNow: async () => null, checkSignaturesStep: async () => {}, latestSignatureCheck: async () => null }));
mock.module('../sensitive/protected-text.js', () => ({ maskForCase: async (_id: string, value: unknown) => value }));
mock.module('../graph/source-links.js', () => ({ graphStateOf: async () => 'UP_TO_DATE' }));
mock.module('../provenance/accepted-links.js', () => ({ acceptedSourceLinks: async () => [] }));
mock.module('../rag/grounding.js', () => ({ checkGroundedness: async (answer: string) => ({ correctedAnswer: answer, score: 1 }) }));

const { readPaper } = await import('../finance/paper.service.js');
const { compareInvoiceTotal } = await import('../finance/invoice-total.rule.js');
const { checkAgainstReference } = await import('../references/reference.service.js');
const { findCopies } = await import('./find-copies.service.js');
const { listSourceLinks } = await import('../provenance/source-link.service.js');
const { readTextCheck } = await import('./text-check.js');
const { pagesText, unreadPages } = await import('./unread-pages.js');
const { verify } = await import('../rag/workflow.js');

function store(id: string, name: keyof typeof documents) {
  pages.push(...(documents[name] as any).pages.map((page: object) => ({ ...page, evidenceFileId: id, textCheck: compared })));
  files.push(row(id));
}
const unreadPage = (id: string, page: number): Page => ({ evidenceFileId: id, page, width: 0, height: 0, rotation: 0, words: [], textCheck: { notCompared: 'not_read', same: 0, values: [] } });
const lines = (count: number) => Array.from({ length: count }, (_, i) => `On day ${i + 1} the driver brought ${1200 + i * 37} bricks to the site at Canal Road`).join('\n');

beforeEach(() => {
  pages = []; files = []; texts = {}; recorded = []; references = [];
});

describe('an invoice and the reply of its supplier', () => {
  const check = async () => {
    const [invoice, source] = [(await readPaper('case-1', 'invoice', 'u1')).reading, (await readPaper('case-1', 'reply', 'u1')).reading];
    return compareInvoiceTotal({ invoice, source, authority: 'AUTHENTICATED' });
  };
  beforeEach(() => {
    store('invoice', 'invoice-r17');
    store('reply', 'supplier-reply-r17');
  });

  it('is decided when every page was read and compared', async () => {
    expect(await check()).toMatchObject({ outcome: 'CONTRADICTED', reasons: [] });
  });

  it.each(['time', 'failed', 'no_reader'])('is not decided when a page was not compared (%s), and names it', async (notCompared) => {
    pages.find(({ evidenceFileId, page }) => evidenceFileId === 'invoice' && page === 1)!.textCheck = { notCompared, same: 0, values: [] };
    const result = await check();
    expect(result.outcome).toBe('INCONCLUSIVE');
    expect(result.reasons).toMatchObject([{ code: 'PAGES_NOT_CERTAIN', document: 'invoice', text: expect.stringContaining('page 1 ') }]);
  });

  it('is not decided when nobody could read a page, and names it', async () => {
    const last = pages.filter(({ evidenceFileId }) => evidenceFileId === 'reply').length + 1;
    pages.push(unreadPage('reply', last));
    files.find(({ id }) => id === 'reply')!.pageCount = last;
    const result = await check();
    expect(result.outcome).toBe('INCONCLUSIVE');
    expect(result.reasons).toContainEqual(expect.objectContaining({ code: 'PAGES_WITHOUT_TEXT', text: expect.stringContaining(`page ${last} gave no text`) }));
  });
});

it('a value that is not in the text is not simply "not found" while a page is unread', async () => {
  store('invoice', 'invoice-r17');
  pages.push(unreadPage('invoice', 2), unreadPage('invoice', 3));
  files.push(row('answer'));
  references = [{
    topic: 'authorised-reference:answer', finishedAt: new Date(),
    claims: [
      { id: 'c0', kind: 'authorised_reference', scope: { agency: 'Office', authorisedBy: 'A', authorityReference: 'B' }, normalizedValue: 'aa' },
      { id: 'c1', kind: 'reference_field', scope: { field: 'Vehicle', value: 'MH 12 AB 1234', found: true, page: 1 }, normalizedValue: 'x' },
    ],
  }];
  await checkAgainstReference('case-1', { referenceFileId: 'answer', subjectFileId: 'invoice', fields: [{ field: 'Vehicle', value: 'MH 12 AB 1234' }] } as never, 'u1');
  const [finding] = recorded[0]!.findings!;
  expect(finding.outcome).toBe('INCONCLUSIVE');
  expect(finding.detail.reasons.find(({ code }: any) => code === 'NOT_IN_FILE').text).toContain('pages 2 to 3, which could not be read');
});

describe('copies', () => {
  beforeEach(() => {
    files.push(row('first'), row('second'));
    texts = { first: lines(12), second: lines(12) };
  });

  it('are called the same when all of both was read', async () => {
    await findCopies('case-1', 'second');
    expect(recorded[0]!.relationships![0].detail.same).toBe(true);
    expect((await listSourceLinks('case-1')).notCompared).toEqual([]);
  });

  it('are proposed, but not called the same, when a page of one could not be read; the file is listed', async () => {
    pages.push(unreadPage('first', 4));
    await findCopies('case-1', 'second');
    expect(recorded[0]!.relationships![0].detail.same).toBe(false);
    expect((await listSourceLinks('case-1')).notCompared.map(({ id }) => id)).toEqual(['first']);
  });
});

it('the pages after the last one that is read count as unread', async () => {
  pages.push(unreadPage('long', 7), { ...unreadPage('long', 500), textCheck: compared });
  files.push(row('long', { pageCount: 620 }), row('short', { pageCount: 3 }));
  const unread = await unreadPages({ caseId: 'case-1' });
  expect([...unread].map(([id, list]) => [id, pagesText(list)])).toEqual([['long', 'pages 7, 501 to 620']]);
});

it('a police form names the pages on which a missing field may stand', async () => {
  const check = { ...compared, isFir: true };
  pages.push({ ...unreadPage('fir', 1), textCheck: check }, { ...unreadPage('fir', 2), textCheck: { ...check, notCompared: 'not_read' } });
  const { fir } = (await readTextCheck('fir'))!;
  expect(fir!.missing).toContain('firNumber');
  expect(fir!.unread).toEqual([2]);
});

describe('the assistant', () => {
  const say = async (answer: string, intent = 'NARRATIVE') => ((await verify({ caseId: 'case-1', intent, results: [{ answer, citations: {} }], ragContext: [] } as never)).results![0] as { answer: string }).answer;

  it('says nothing more when all files were read', async () => {
    files.push(row('first'));
    expect(await say("Not found in this case's evidence.")).toBe("Not found in this case's evidence.");
  });

  it('names what was not read, so that "not found" is not taken as final', async () => {
    files.push(row('bill'), row('late', { processingStatus: 'PROCESSING' }), row('broken', { processingStatus: 'FAILED' }));
    pages.push(unreadPage('bill', 3), unreadPage('bill', 4));
    expect(await say("Not found in this case's evidence.")).toBe(
      "Not found in this case's evidence.\n\nNot everything was read, so something can be missing in this answer: bill.pdf (pages 3 to 4 could not be read); late.pdf (not read yet); broken.pdf (could not be read).",
    );
    expect(await say('Good morning.', 'SMALLTALK')).toBe('Good morning.');
  });
});
