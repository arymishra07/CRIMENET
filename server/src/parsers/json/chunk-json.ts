/**
 * JSON exports, such as a social media account's posts or messages. Each record is written out as
 * "label: value" lines, so the people, phone numbers and places in it reach the same field and
 * entity extraction as a typed statement. Self-registers on import.
 */
import { RecursiveCharacterTextSplitter } from '@langchain/textsplitters';
import { AppError } from '../../types/app-error.js';
import { registerParser } from '../registry.js';
import { extractParties } from '../doc/extract-parties.js';
import { extractStructuredFields } from '../doc/extract-structured-fields.js';
import { decodeText } from '../text/chunk-text.js';
import type { FileParser, ParsedChunk, ParserOptions } from '../types.js';

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

const isRecord = (value: Json): value is { [key: string]: Json } =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** "created_at" and "createdAt" both read as "created at". */
function label(key: string): string {
  return key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .trim()
    .toLowerCase();
}

/**
 * The records an export holds: the items of a top-level list, or of the one list of objects an
 * envelope such as `{ "posts": [...] }` wraps, or else the whole document as a single record.
 */
export function findRecords(doc: Json): Json[] {
  if (Array.isArray(doc)) return doc;
  if (isRecord(doc)) {
    const lists = Object.values(doc).filter(
      (value): value is Json[] => Array.isArray(value) && value.length > 0 && value.every(isRecord),
    );
    if (lists.length === 1) return lists[0]!;
  }
  return [doc];
}

/** One record as "label: value" lines; nested objects give "author name: ...". */
export function flatten(value: Json, path: string[] = []): string[] {
  const name = path.map(label).filter(Boolean).join(' ');
  if (value === null || value === '') return [];
  if (typeof value !== 'object') return [name ? `${name}: ${String(value)}` : String(value)];
  if (Array.isArray(value)) {
    if (value.every((item) => item === null || typeof item !== 'object')) {
      const items = value.filter((item) => item !== null && item !== '').map(String);
      if (items.length === 0) return [];
      return [name ? `${name}: ${items.join(', ')}` : items.join(', ')];
    }
    return value.flatMap((item) => flatten(item, path));
  }
  return Object.entries(value).flatMap(([key, item]) => flatten(item, [...path, key]));
}

export const jsonParser: FileParser = {
  mimeTypes: ['application/json'],

  async parse(buffer: Buffer, opts: ParserOptions): Promise<ParsedChunk[]> {
    let doc: Json;
    try {
      doc = JSON.parse(decodeText(buffer).replace(/^\uFEFF/, ''));
    } catch {
      throw AppError.unprocessable(422, `${opts.fileName} is not valid JSON, so it could not be read.`);
    }

    const records = findRecords(doc)
      .map((record) => flatten(record).join('\n'))
      .filter((block) => block.trim().length > 0);
    const content = records.join('\n\n');
    const { recognizedFields, unrecognizedFields } = extractStructuredFields(content);
    // Record by record: a number in one post is not the author's of the post before.
    const parties = records.flatMap((record) => extractParties(record));
    if (parties.length > 0) recognizedFields.parties = parties;
    else delete recognizedFields.parties;

    const splitter = new RecursiveCharacterTextSplitter({
      chunkSize: opts.chunkSize ?? 1_000,
      chunkOverlap: opts.chunkOverlap ?? 100,
    });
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
          mimeType: 'application/json',
          ...(opts.sourceId !== undefined && { sourceId: opts.sourceId }),
          recognizedFields,
          unrecognizedFields,
        },
      }));
  },
};

registerParser(jsonParser);
