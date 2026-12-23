/**
 * Text documents of word processors: DOCX, DOC, RTF and ODT. Their text is cut into parts between paragraphs. What was not
 * read of a stored file is written into its steps, so that nobody takes the text for all of it.
 */
import { RecursiveCharacterTextSplitter } from '@langchain/textsplitters';
import { noteReading, PICTURES } from '../../evidence/reading-notes.js';
import { registerParser } from '../registry.ts';
import { DOCX, extractDocText } from './extract-doc.ts';
import { extractStructuredFields } from './extract-structured-fields.js';
import type { FileParser, ParsedChunk, ParserOptions } from '../types.ts';

const DEFAULT_CHUNK_SIZE = 1_000;
const DEFAULT_CHUNK_OVERLAP = 100;

const docParser: FileParser = {
  mimeTypes: [DOCX, 'application/msword', 'application/rtf', 'application/vnd.oasis.opendocument.text'],

  async parse(buffer: Buffer, opts: ParserOptions): Promise<ParsedChunk[]> {
    const mimeType = opts.mimeType ?? DOCX;
    const { parts, note, complete } = await extractDocText(buffer, mimeType);
    if (opts.sourceId && note) await noteReading(opts.sourceId, PICTURES, { note, complete });

    const { recognizedFields, unrecognizedFields } = extractStructuredFields(parts.join('\n\n'));
    const splitter = new RecursiveCharacterTextSplitter({ chunkSize: opts.chunkSize ?? DEFAULT_CHUNK_SIZE, chunkOverlap: opts.chunkOverlap ?? DEFAULT_CHUNK_OVERLAP });
    // No part is mixed with the next one: text read in a picture never stands in one piece with what is written.
    const texts = (await Promise.all(parts.map((part) => splitter.splitText(part)))).flat().map((text) => text.trim()).filter(Boolean);
    return texts.map((text, chunkIndex) => ({
      text,
      metadata: {
        // A document has no fixed pages until it is printed.
        page: 1, totalPages: 1, chunkIndex, fileName: opts.fileName, mimeType,
        ...(opts.sourceId !== undefined && { sourceId: opts.sourceId }),
        recognizedFields, unrecognizedFields,
      },
    }));
  },
};

registerParser(docParser);
