/**
 * PDF chunk-pages — the `chunkPage` step of the PDF parsing pipeline.
 *
 * For every page emitted by `extractPages`, we run LangChain's
 * `RecursiveCharacterTextSplitter` which respects semantic boundaries:
 *   paragraph → line → sentence → word
 *
 * Chunks never span two pages, so every chunk carries an exact `page`
 * citation in its metadata — critical for the NotebookLM-style UX.
 *
 * Self-registers the PDF parser into the global registry on import, so
 * callers need only `import './parsers/pdf/chunk-pages.js'` (or import it
 * transitively via `parsers/index.ts`) to activate it.
 */

import { RecursiveCharacterTextSplitter } from '@langchain/textsplitters';
import { registerParser } from '../registry.ts';
import { createAndAnchorArtifact } from '../../utils/artifact.js';
import prisma from '../../lib/db.js';
import { readPdf, type ReadPdf } from './extract-pages.ts';
import { compareReadings } from './compare-readings.js';
import { isUnread } from '../../evidence/unread-pages.js';
import { tableOfPdf } from '../../importers/pdf/build-table.js';
import { keepPdfTable } from '../../importers/pdf/kept-table.js';
import { extractStructuredFields } from '../doc/extract-structured-fields.js';
import { readFirForm, splitFirPages, type FormSection } from './fir-form.js';
import type { FileParser, PageText, ParsedChunk, ParserOptions } from '../types.ts';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const DEFAULT_CHUNK_SIZE = 1000;
const DEFAULT_CHUNK_OVERLAP = 100;
const PDF_MIME_TYPE = 'application/pdf' as const;

// ---------------------------------------------------------------------------
// Core chunking logic (pure, exported for direct testing)
// ---------------------------------------------------------------------------

/**
 * Chunk an array of `PageText` objects into `ParsedChunk`s.
 *
 * Each page is split independently using `RecursiveCharacterTextSplitter` so
 * that chunks never cross page boundaries.  Short pages that fit under
 * `chunkSize` become exactly one chunk; long pages become multiple chunks,
 * all tagged with the same `page` number.
 *
 * @param pages   - Ordered `PageText` array from `extractPages`.
 * @param opts    - Chunking + metadata options.
 */
export async function chunkPages(
  pages: Array<PageText & { section?: FormSection }>,
  opts: Partial<ParserOptions> = {},
  structFields?: { recognizedFields: any, unrecognizedFields: any }
): Promise<ParsedChunk[]> {
  const chunkSize = opts.chunkSize ?? DEFAULT_CHUNK_SIZE;
  const chunkOverlap = opts.chunkOverlap ?? DEFAULT_CHUNK_OVERLAP;
  const fileName = opts.fileName ?? '';
  const mimeType = opts.mimeType ?? PDF_MIME_TYPE;

  const splitter = new RecursiveCharacterTextSplitter({
    chunkSize,
    chunkOverlap,
    // Default separators: \n\n → \n → ". " → " " → ""
    // This preserves paragraph → line → sentence → word order.
  });

  const chunks: ParsedChunk[] = [];

  let chunkIndex = 0;
  let pageNumber: number | undefined;

  for (const page of pages) {
    if (page.pageNumber !== pageNumber) chunkIndex = 0;
    pageNumber = page.pageNumber;
    const texts = await splitter.splitText(page.text);

    for (const part of texts) {
      const text = part.trim();

      // Drop degenerate chunks that are pure whitespace after splitting.
      if (text.length === 0) continue;

      chunks.push({
        text,
        metadata: {
          page: page.pageNumber,
          totalPages: page.totalPages,
          chunkIndex: chunkIndex++,
          fileName,
          mimeType,
          // Only include sourceId when the caller supplied one.
          ...(opts.sourceId !== undefined && { sourceId: opts.sourceId }),
          // The form fields of the whole document: entity linking reads the accused from them.
          ...structFields,
          ...(page.section && { sectionPath: page.section }),
        },
      });
    }
  }

  return chunks;
}

// ---------------------------------------------------------------------------
// FileParser implementation + self-registration
// ---------------------------------------------------------------------------

/**
 * The PDF `FileParser` implementation.
 *
 * Wires `extractPages` → `chunkPages` into the single `parse` method that
 * the registry calls through `rawChunk`.
 */
const pdfParser: FileParser = {
  mimeTypes: [PDF_MIME_TYPE],

  parse: async (buffer: Buffer, opts: ParserOptions): Promise<ParsedChunk[]> => usePdf(await readPdf(buffer), opts),
};

/** Keeps what was read from a PDF and cuts its text into chunks. */
export async function usePdf({ pages, totalPages, pagesInFile, layout, readings }: ReadPdf, opts: ParserOptions): Promise<ParsedChunk[]> {
  const fullText = pages.map(p => p.text).join('\n\n');
  const firFields = readFirForm(pages);
  const struct = firFields
    ? { recognizedFields: firFields, unrecognizedFields: {} }
    : extractStructuredFields(fullText);

  if (opts.sourceId) {
    const evidenceFileId = opts.sourceId;
    await prisma.evidenceFile.update({ where: { id: evidenceFileId }, data: { pageCount: pagesInFile } });
    await prisma.evidencePage.deleteMany({ where: { evidenceFileId } });
    const checks = compareReadings(readings);
    if (layout.length > 0) {
      const checkOf = new Map(readings.map(({ page }, i) => [page, checks[i] as object | undefined]));
      await prisma.evidencePage.createMany({
        data: layout.map(({ words, ...page }) => ({ ...page, evidenceFileId, words: words as object[], textCheck: checkOf.get(page.page) })),
      });
    }

    const fullTables = pages.flatMap(p => p.tables || []);

    await createAndAnchorArtifact(opts.sourceId, 'OCR_TEXT', fullText, 'document-analysis-service', '1.0');
    if (fullTables.length > 0) {
      await createAndAnchorArtifact(opts.sourceId, 'TABLE_JSON', JSON.stringify(fullTables, null, 2), 'document-analysis-service', '1.0');
    }

    // A statement or a call list in the text can be taken over like a spreadsheet.
    const differing = readings.filter((_, i) => checks[i]?.values.some(({ status }) => status === 'different')).map(({ page }) => page);
    await keepPdfTable(evidenceFileId, await tableOfPdf(readings, differing));

    const hasLowConfidence = pages.some(p => p.confidence !== undefined && p.confidence < 0.7);
    const notRead = readings.some(({ notCompared }) => isUnread(notCompared));
    if (hasLowConfidence || notRead || pagesInFile > totalPages) {
      await prisma.evidenceFile.update({
        where: { id: opts.sourceId },
        data: { processingStatus: 'NEEDS_REVIEW' }
      });
    }
  }

  return chunkPages(firFields ? splitFirPages(pages) : pages, opts, {
    recognizedFields: struct.recognizedFields,
    unrecognizedFields: struct.unrecognizedFields
  });
}

// Self-register when this module is imported.
registerParser(pdfParser);
