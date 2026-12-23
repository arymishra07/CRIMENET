/**
 * Global registry that maps MIME types → file parsers.
 *
 * Parsers self-register by importing this module and calling `registerParser`.
 * Callers only ever use the `rawChunk` entry-point — they are completely
 * decoupled from concrete parser implementations.
 */

import { fileTypeFromBuffer } from 'file-type';
import { extname } from 'path';
import type { FileParser, ParsedChunk, ParserOptions, RawDocument } from './types.js';

// ---------------------------------------------------------------------------
// Internal registry state
// ---------------------------------------------------------------------------

const registry = new Map<string, FileParser>();

// ---------------------------------------------------------------------------
// MIME-type detection helpers (private)
// ---------------------------------------------------------------------------

/** Map of lowercase file extensions → MIME types for the extension fallback. */
const EXTENSION_MIME_MAP: Record<string, string> = {
  '.pdf':  'application/pdf',
  '.txt':  'text/plain',
  '.md':   'text/markdown',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.doc':  'application/msword',
  '.rtf':  'application/rtf',
  '.odt':  'application/vnd.oasis.opendocument.text',
  '.csv':  'text/csv',
  '.json': 'application/json',
};

/**
 * Resolve the MIME type for a document using a three-step strategy:
 *
 * 1. **Explicit override** — use `doc.mimeType` if the caller provided one.
 * 2. **Magic bytes** — use `file-type` to read the file signature (most reliable).
 * 3. **Extension fallback** — look up the file extension in `EXTENSION_MIME_MAP`.
 *
 * Throws when none of the three steps can determine the type, which lets the
 * caller get a clear error rather than a silent no-op.
 */
async function resolveMimeType(doc: RawDocument): Promise<string> {
  // Step 1 — explicit override wins
  if (doc.mimeType) return doc.mimeType;

  // Step 2 — magic bytes (reliable, format-agnostic)
  const detected = await fileTypeFromBuffer(doc.buffer);
  if (detected) return detected.mime;

  // Step 3 — extension fallback for text-based formats whose magic bytes
  //           are indistinguishable (plain text, markdown, CSV, JSON, …)
  const ext = extname(doc.fileName).toLowerCase();
  const fromExt = EXTENSION_MIME_MAP[ext];
  if (fromExt) return fromExt;

  throw new Error(
    `[parsers/registry] Could not determine MIME type for "${doc.fileName}". ` +
    `Pass an explicit \`mimeType\` field in the RawDocument, or use a recognised file extension.`,
  );
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Register a `FileParser` for one or more MIME types.
 * Duplicate MIME-type registrations throw to prevent silent overwrites.
 *
 * @example
 * ```ts
 * registerParser(pdfParser);
 * ```
 */
export function registerParser(parser: FileParser): void {
  for (const mimeType of parser.mimeTypes) {
    if (registry.has(mimeType)) {
      throw new Error(
        `[parsers/registry] A parser for "${mimeType}" is already registered. ` +
        `Deregister the existing one first.`,
      );
    }
    registry.set(mimeType, parser);
  }
}

/**
 * The **single public entry-point** for the entire parsing pipeline.
 *
 * Pass a `RawDocument` and get back an ordered array of `ParsedChunk`s ready
 * for embedding and Pinecone indexing.  You never have to think about MIME
 * types, parsers, or chunking strategy — it's all handled internally.
 *
 * @example
 * ```ts
 * // Inside an Inngest step or Express route:
 * import { rawChunk } from '../parsers/registry.js';
 *
 * const chunks = await rawChunk({
 *   buffer: fileBuffer,
 *   fileName: 'annual-report.pdf',
 *   sourceId: source.id,
 * });
 * ```
 *
 * @throws {Error} When the MIME type cannot be determined.
 * @throws {Error} When no parser is registered for the resolved MIME type.
 */
export async function rawChunk(doc: RawDocument): Promise<ParsedChunk[]> {
  const mimeType = await resolveMimeType(doc);

  const parser = registry.get(mimeType);
  if (!parser) {
    const supported = [...registry.keys()].join(', ') || 'none';
    throw new Error(
      `[parsers/registry] No parser registered for MIME type "${mimeType}". ` +
      `Supported types: ${supported}`,
    );
  }

  // Build the resolved ParserOptions from the flat RawDocument fields.
  const opts: ParserOptions = {
    fileName:     doc.fileName,
    sourceId:     doc.sourceId,
    chunkSize:    doc.chunkSize,
    chunkOverlap: doc.chunkOverlap,
    mimeType,
  };

  return parser.parse(doc.buffer, opts);
}

/**
 * Returns the set of currently registered MIME types.
 * Useful for early validation at upload time (reject unsupported types before
 * reading the whole buffer).
 */
export function supportedMimeTypes(): Set<string> {
  return new Set(registry.keys());
}
