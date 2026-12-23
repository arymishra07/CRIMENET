/**
 * Public API barrel for the pluggable parser pipeline.
 *
 * Importing this module activates ALL built-in parsers via their
 * self-registration side-effects. To add a new parser:
 *   1. Implement `FileParser` in a new `parsers/<type>/chunk-<type>.ts`.
 *   2. Add `import './<type>/chunk-<type>.ts'` below.
 */

// --- Public API ---
export { rawChunk, supportedMimeTypes, registerParser } from './registry.js';
export { parseStructuredCsv } from './csv/csv.parser.js';
export type {
  ParsedChunk,
  ChunkMetadata,
  ParserOptions,
  FileParser,
  PageText,
  RawDocument,
} from './types.js';

// --- Parser registrations (order does not matter) ---
// Each import triggers the parser's self-registration into the global registry.
import './pdf/chunk-pages.js';
import './image/chunk-image.js';
import './doc/chunk-doc.js';
import './csv/csv.parser.js';
import './text/chunk-text.js';
import './json/chunk-json.js';
