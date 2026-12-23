/**
 * Core contracts for the pluggable file-parser pipeline.
 *
 * Callers only ever import `rawChunk` from `registry.ts` — they never
 * touch a concrete parser directly.  Adding a new file-type parser is a
 * matter of implementing `FileParser` and calling `registerParser`.
 */

// ---------------------------------------------------------------------------
// Output unit
// ---------------------------------------------------------------------------

/** Rich metadata attached to every chunk that leaves this pipeline. */
export interface ChunkMetadata {
  /** 1-based page number (document types that don't have pages set this to 1). */
  page: number;
  /** Total number of pages in the source document. */
  totalPages: number;
  /** 0-based index of this chunk within its page. */
  chunkIndex: number;
  /** Original file name as provided by the caller. */
  fileName: string;
  /** MIME type of the source file, e.g. "application/pdf". */
  mimeType: string;
  /** Optional caller-supplied identifier (e.g. a DB record ID for the source). */
  sourceId?: string;
  
  startOffset?: number;
  endOffset?: number;
  /** "form" marks printed labels, which are read by rules only. */
  sectionPath?: string;

  // ---------------------------------------------------------------------------
  // Image-specific fields (image/jpeg, image/png parsers only)
  // ---------------------------------------------------------------------------

  /**
   * Whether a human face was detected in the image via OpenAI Vision.
   * Only present on chunks produced by the image parser.
   */
  containsFace?: boolean;
  /** Number of distinct faces detected. */
  faceCount?: number;
  /**
   * AI-generated semantic description of the image (used as the embedding
   * content when no meaningful OCR text is present).
   */
  imageDescription?: string;

  // ---------------------------------------------------------------------------
  // NLP Metadata (added during ingestion)
  // ---------------------------------------------------------------------------
  recognizedFields?: any;
  unrecognizedFields?: any;
}

/** A single retrievable text chunk produced by a parser. */
export interface ParsedChunk {
  /** The raw text content of this chunk. */
  text: string;
  /** Rich metadata for citation, filtering, and Pinecone storage. */
  metadata: ChunkMetadata;
}

// ---------------------------------------------------------------------------
// Intermediate representation between extraction and chunking
// ---------------------------------------------------------------------------

/** A single page extracted from a document before chunking. */
export interface PageText {
  /** 1-based page number. */
  pageNumber: number;
  /** Total pages in the document (constant across all pages from one parse). */
  totalPages: number;
  /** Raw text content of the page. */
  text: string;
  tables?: any[];
  pageClass?: string;
  /** Mean OCR score of the page, 0 to 1; absent when the text was not read by OCR. */
  confidence?: number;
}

// ---------------------------------------------------------------------------
// RawDocument — the single argument type for rawChunk()
// ---------------------------------------------------------------------------

/**
 * Everything `rawChunk` needs to process an uploaded file.
 *
 * The caller never has to figure out the MIME type — if `mimeType` is omitted
 * the registry detects it automatically from magic bytes, with a filename
 * extension fallback.
 *
 * @example
 * ```ts
 * const chunks = await rawChunk({
 *   buffer: fileBuffer,
 *   fileName: 'annual-report.pdf',
 *   sourceId: source.id,
 * });
 * ```
 */
export interface RawDocument {
  /** Raw file bytes. */
  buffer: Buffer;
  /**
   * Original file name — stored verbatim in chunk metadata and used as a
   * fallback hint for MIME-type detection when magic bytes are inconclusive.
   */
  fileName: string;
  /**
   * Explicit MIME type override.  When omitted, the registry auto-detects
   * from magic bytes and falls back to the file extension.
   */
  mimeType?: string;
  /**
   * Optional caller-supplied identifier (e.g. a Prisma `Source.id`).
   * Passed straight through to every chunk's metadata.
   */
  sourceId?: string;
  /**
   * Maximum characters per chunk.
   * @default 1000
   */
  chunkSize?: number;
  /**
   * Character overlap between adjacent chunks to preserve context at
   * boundaries.
   * @default 100
   */
  chunkOverlap?: number;
}

// ---------------------------------------------------------------------------
// ParserOptions — internal contract between registry and concrete parsers
// ---------------------------------------------------------------------------

/**
 * Resolved options forwarded to every `FileParser.parse` call.
 * Derived by the registry from a `RawDocument`; parsers never construct this
 * themselves.
 */
export interface ParserOptions {
  chunkSize?: number;
  chunkOverlap?: number;
  /** Resolved file name (always present after registry processing). */
  fileName: string;
  sourceId?: string;
  /**
   * The resolved MIME type for this document.
   * Forwarded from the registry's MIME-detection result so parsers don't
   * have to re-detect the type they've already been selected for.
   */
  mimeType?: string;
}

// ---------------------------------------------------------------------------
// FileParser interface — implement this for every new file type
// ---------------------------------------------------------------------------

/**
 * Contract every concrete parser must satisfy.
 *
 * @example
 * ```ts
 * const myParser: FileParser = {
 *   mimeTypes: ['text/plain'],
 *   async parse(buffer, opts) { ... },
 * };
 * registerParser(myParser);
 * ```
 */
export interface FileParser {
  /**
   * One or more MIME types this parser handles.
   * All entries are registered when you call `registerParser`.
   */
  mimeTypes: string[];
  /**
   * Parse `buffer` and return an ordered array of `ParsedChunk`s.
   * Implementations should be pure (no side-effects beyond reading the buffer)
   * so they remain independently testable.
   */
  parse(buffer: Buffer, opts: ParserOptions): Promise<ParsedChunk[]>;
}
