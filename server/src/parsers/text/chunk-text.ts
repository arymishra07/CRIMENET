/** Plain text: a statement or report saved as .txt. Self-registers on import. */
import { RecursiveCharacterTextSplitter } from '@langchain/textsplitters';
import iconv from 'iconv-lite';
import { registerParser } from '../registry.js';
import { extractStructuredFields } from '../doc/extract-structured-fields.js';
import { twoByteOrder } from '../../evidence/plain-text.js';
import type { FileParser, ParsedChunk, ParserOptions } from '../types.js';

/** Text of Excel and Notepad has two bytes for each letter. Older Windows tools save in a single-byte code page, which is not valid UTF-8. */
export function decodeText(buffer: Buffer): string {
  const wide = twoByteOrder(buffer);
  if (wide) return iconv.decode(buffer, wide);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    return iconv.decode(buffer, 'windows-1252');
  }
}

export const textParser: FileParser = {
  mimeTypes: ['text/plain'],

  async parse(buffer: Buffer, opts: ParserOptions): Promise<ParsedChunk[]> {
    const splitter = new RecursiveCharacterTextSplitter({
      chunkSize: opts.chunkSize ?? 1_000,
      chunkOverlap: opts.chunkOverlap ?? 100,
    });
    const content = decodeText(buffer);
    const { recognizedFields, unrecognizedFields } = extractStructuredFields(content);
    const texts = await splitter.splitText(content);

    return texts
      .map((text) => text.trim())
      .filter((text) => text.length > 0)
      .map((text, chunkIndex) => ({
        text,
        metadata: {
          page: 1,
          totalPages: 1,
          chunkIndex,
          fileName: opts.fileName,
          mimeType: 'text/plain',
          ...(opts.sourceId !== undefined && { sourceId: opts.sourceId }),
          recognizedFields,
          unrecognizedFields,
        },
      }));
  },
};

registerParser(textParser);
