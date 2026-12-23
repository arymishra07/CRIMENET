/** Word, RTF and ODT files: their text, and what is said about the pictures in them. The answers of the document service are invented. */
import { beforeEach, describe, expect, it, mock } from 'bun:test';
import JSZip from 'jszip';

mock.module('../../env.js', () => ({ env: { DOCUMENT_ANALYSIS_SERVICE_URL: 'http://documents', IN_BOUNDARY_HOSTS: 'documents', INTERNAL_SERVICE_KEY: 'k', LOG_LEVEL: 'silent' } }));
let steps: Array<Record<string, any>> = [];
let states: string[] = [];
mock.module('../../lib/db.js', () => ({
  default: {
    evidenceStageLog: { create: async ({ data }: any) => void steps.push(data), findMany: async () => [...steps].reverse() },
    evidenceFile: { update: async ({ data }: any) => void states.push(data.processingStatus) },
  },
}));
let answer: () => Response;
let asked = 0;
globalThis.fetch = (async () => (asked++, answer())) as never;

const { DOCX, extractDocText } = await import('./extract-doc.js');
await import('./chunk-doc.js');
const { rawChunk } = await import('../registry.js');
const { readingNotes } = await import('../../evidence/reading-notes.js');

const ODT = 'application/vnd.oasis.opendocument.text';
const office = (more: object) => Response.json({ text: null, beside: [], pictures: [], others: 0, cut: false, ...more });
const picture = (number: number, state: string, text?: string, confidence = 0.95) => ({ number, state, ...(text && { text, confidence }) });

async function docx(text: string, withPicture = false): Promise<Buffer> {
  const zip = new JSZip();
  zip.file('[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
  zip.file('_rels/.rels', '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
  zip.file('word/document.xml', `<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:body></w:document>`);
  if (withPicture) zip.file('word/media/image1.png', 'x');
  return zip.generateAsync({ type: 'nodebuffer' });
}
const chunksOf = async (buffer: Buffer, mimeType: string) => (await rawChunk({ buffer, fileName: 'a', mimeType, sourceId: 'ev' })).map(({ text }) => text);

beforeEach(() => {
  steps = []; states = []; asked = 0;
  answer = () => { throw new Error('not asked for'); };
});

describe('the text of an office file', () => {
  it('of a DOCX without pictures needs no other service and no note', async () => {
    expect(await chunksOf(await docx('The van left Canal Road at nine.'), DOCX)).toEqual(['The van left Canal Road at nine.']);
    expect([asked, steps, states]).toEqual([0, [], []]);
  });

  it('is kept apart from what stands in a picture of the file, and the officer is told how many there are', async () => {
    answer = () => office({ pictures: [picture(1, 'read', 'Receipt 4417, INR 12,500'), picture(2, 'empty'), picture(3, 'small')] });
    expect(await chunksOf(await docx('See the receipt.', true), DOCX)).toEqual(['See the receipt.', 'Picture 1 in the file (its text was read by software):\nReceipt 4417, INR 12,500']);
    expect((await readingNotes('ev')).readingNotes).toEqual(['The file holds 2 pictures. Software read the text in 1 of them. No text was found in 1.']);
    expect(states).toEqual([]);
  });

  it('is read without its pictures when the service is away, and the file waits for a look', async () => {
    answer = () => new Response('away', { status: 503 });
    expect(await chunksOf(await docx('See the receipt.', true), DOCX)).toEqual(['See the receipt.']);
    expect((await readingNotes('ev')).readingNotes[0]).toContain('They were not read');
    expect(states).toEqual(['NEEDS_REVIEW']);
  });

  it('of the older and open formats comes from the document service, with headers and notes named', async () => {
    answer = () => office({ text: 'The lorry was unloaded.', beside: [{ label: 'Header', text: 'Godown register' }] });
    for (const mime of ['application/msword', 'application/rtf', ODT]) expect(await chunksOf(Buffer.from('x'), mime)).toEqual(['The lorry was unloaded.', 'Header:\nGodown register']);
    expect(asked).toBe(3);
  });

  it('names pictures nobody could read, unclear ones, drawings and a cut end', async () => {
    answer = () => office({ text: 'a', pictures: [picture(1, 'unread'), picture(2, 'read', 'Rcpt', 0.4)], others: 1, cut: true });
    expect(await extractDocText(Buffer.from('x'), ODT)).toMatchObject({
      complete: false,
      note: 'The file holds 2 pictures. Software read the text in 1 of them. 1 could not be read. Look at it yourself. The text in 1 picture was hard to read and can be wrong. 1 drawing or embedded object could not be opened, so nothing was read there. The text is longer than can be taken in, so its end is missing.',
    });
  });

  it('is refused in a sentence when the file is damaged, locked or empty', async () => {
    const refusal = (work: Promise<unknown>) => work.then(() => null, ({ statusCode, message }) => [statusCode, message]);
    expect(await refusal(extractDocText(Buffer.from('PK cut off'), DOCX))).toEqual([422, 'The Word file is damaged or locked, so it could not be read.']);
    answer = () => Response.json({ detail: 'The Word file is locked with a password.' }, { status: 422 });
    expect(await refusal(extractDocText(Buffer.from('x'), 'application/msword'))).toEqual([422, 'The Word file is locked with a password.']);
    answer = () => office({ text: ' ' });
    expect(await refusal(extractDocText(Buffer.from('x'), 'application/rtf'))).toEqual([422, 'There is no text in this document, so nothing could be read. It may be empty.']);
  });
});

describe('what was left out', () => {
  const at = (stage: string, more: object = {}) => ({ stage, error: null, metrics: null, ...more });

  it('is told of the last reading only', async () => {
    steps = [at('INIT'), at('READ_PAGES', { error: 'old problem' }), at('INIT'), at('READ_PAGES', { error: 'The file has 620 pages. Only the first 500 were read.' })];
    expect(await readingNotes('ev')).toEqual({ readingNotes: ['The file has 620 pages. Only the first 500 were read.'], needsPassword: false });
    steps.push(at('INIT'), at('READ_PAGES'));
    expect(await readingNotes('ev')).toEqual({ readingNotes: [], needsPassword: false });
  });

  it('asks for the password of a locked PDF', async () => {
    steps = [at('INIT'), at('READ_PAGES', { error: 'The PDF is locked with a password' })];
    expect(await readingNotes('ev')).toEqual({ readingNotes: [], needsPassword: true });
  });
});
