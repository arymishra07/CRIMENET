import { RecursiveCharacterTextSplitter } from '@langchain/textsplitters';
import { registerParser } from '../registry.js';
import type { FileParser, ParsedChunk, ParserOptions } from '../types.js';
import { env } from '../../env.js';
import { safeFetch } from '../../utils/fetch.js';
import { refusalOf } from '../document-service.js';
import { createAndAnchorArtifact } from '../../utils/artifact.js';
import { extractStructuredFields } from '../doc/extract-structured-fields.js';
import prisma from '../../lib/db.js';
import { compareReadings } from '../pdf/compare-readings.js';
import { usePdf } from '../pdf/chunk-pages.js';
import { toReadPdf } from '../pdf/extract-pages.js';
import { readFirForm } from '../pdf/fir-form.js';
import { holdsPages, PICTURES } from '../../evidence/picture-kinds.js';

const DEFAULT_CHUNK_SIZE    = 1_000;
const DEFAULT_CHUNK_OVERLAP = 100;

/** Each page of a scan is read for some seconds, all of them in one step. What lies behind the last one is reported as not read. */
const MOST_SCANNED_PAGES = 100;
const PAGES_AT_ONCE = 2;

/** One page of a picture as the document service read it, and how many there are. */
async function askForPage(buffer: Buffer, mimeType: string, fileName: string | undefined, number: number): Promise<{ pages: any[]; totalPages: number }> {
  if (!env.DOCUMENT_ANALYSIS_SERVICE_URL) {
    throw new Error('DOCUMENT_ANALYSIS_SERVICE_URL required for image parsing');
  }

  const formData = new FormData();
  formData.append('file', new Blob([buffer as any], { type: mimeType }), fileName || 'image.img');
  formData.append('picture_page', String(number));

  const res = await safeFetch(`${env.DOCUMENT_ANALYSIS_SERVICE_URL}/analyze`, {
    method: 'POST',
    headers: { 'x-internal-service-key': env.INTERNAL_SERVICE_KEY },
    body: formData
  });

  if (!res.ok) {
    throw await refusalOf(res, 'Image analysis');
  }

  return await res.json() as { pages: any[]; totalPages: number };
}

export const readPicture = async (buffer: Buffer, mimeType: string, fileName?: string): Promise<any> =>
  (await askForPage(buffer, mimeType, fileName, 1)).pages[0];

/** All pages of a scan, read and kept as those of a PDF are. */
async function readScan(buffer: Buffer, opts: ParserOptions): Promise<ParsedChunk[]> {
  const ask = (number: number) => askForPage(buffer, 'image/tiff', opts.fileName, number);
  const { pages, totalPages } = await ask(1);
  const last = Math.min(totalPages, MOST_SCANNED_PAGES);
  for (let next = 2; next <= last; next += PAGES_AT_ONCE) {
    const numbers = Array.from({ length: Math.min(PAGES_AT_ONCE, last - next + 1) }, (_, i) => next + i);
    pages.push(...(await Promise.all(numbers.map(ask))).flatMap((answer) => answer.pages));
  }
  for (let number = last + 1; number <= totalPages; number++) pages.push({ pageNumber: number, width: 0, height: 0, fileReading: { text: '', tables: [], words: [] }, notCompared: 'not_read' });
  return usePdf(toReadPdf(pages, totalPages), opts);
}

/** A picture is one page with one reading: nothing in the file itself to compare it with. */
export const checkPicture = (page: any) =>
  compareReadings([{ page: 1, file: page.fileReading, picture: page.pictureReading, notCompared: page.notCompared, turned: page.turned }])[0]!;

/** What a page states about itself. A picture of the police form is read by the rules of that form, as its PDF is. */
export function fieldsOnPicture(text: string) {
  const form = readFirForm([{ pageNumber: 1, totalPages: 1, text }]);
  return form ? { recognizedFields: form, unrecognizedFields: {} } : extractStructuredFields(text);
}

const imageParser: FileParser = {
  mimeTypes: PICTURES,

  async parse(buffer: Buffer, opts: ParserOptions): Promise<ParsedChunk[]> {
    if (holdsPages(opts.mimeType)) return readScan(buffer, opts);
    const chunkSize    = opts.chunkSize    ?? DEFAULT_CHUNK_SIZE;
    const chunkOverlap = opts.chunkOverlap ?? DEFAULT_CHUNK_OVERLAP;
    const mimeType     = opts.mimeType ?? 'image/jpeg';

    const page = await readPicture(buffer, mimeType, opts.fileName);
    const text = page?.text?.trim() || '';

    // Its boxes are in its own pixels, counted as points.
    if (opts.sourceId && page?.fileReading && page.width > 0 && page.height > 0) {
      const textCheck = checkPicture(page);
      const placed = { width: page.width, height: page.height, rotation: page.rotation ?? 0, words: page.words, textCheck: textCheck as object };
      await prisma.evidencePage.upsert({
        where: { evidenceFileId_page: { evidenceFileId: opts.sourceId, page: 1 } },
        create: { evidenceFileId: opts.sourceId, page: 1, ...placed },
        update: placed,
      });
    }

    if (opts.sourceId && text) {
      await createAndAnchorArtifact(opts.sourceId, 'OCR_TEXT', text, 'document-analysis-service', '1.0');
      
      const confidence = page?.confidence ?? 1.0;
      if (confidence < 0.7) {
        await prisma.evidenceFile.update({
          where: { id: opts.sourceId },
          data: { processingStatus: 'NEEDS_REVIEW' }
        });
      }
    }

    const splitter = new RecursiveCharacterTextSplitter({ chunkSize, chunkOverlap });
    const texts = text ? await splitter.splitText(text) : [];
    const { recognizedFields, unrecognizedFields } = fieldsOnPicture(text);

    const chunks: ParsedChunk[] = [];

    for (let chunkIndex = 0; chunkIndex < texts.length; chunkIndex++) {
      const chunkText = texts[chunkIndex]!.trim();
      const startOffset = text.indexOf(chunkText);
      const endOffset = startOffset >= 0 ? startOffset + chunkText.length : undefined;
      chunks.push({
        text: chunkText,
        metadata: {
          page: 1, totalPages: 1, chunkIndex,
          fileName: opts.fileName, mimeType,
          startOffset, endOffset,
          ...(opts.sourceId !== undefined && { sourceId: opts.sourceId }),
          recognizedFields,
          unrecognizedFields,
        },
      });
    }

    return chunks;
  },
};

registerParser(imageParser);
