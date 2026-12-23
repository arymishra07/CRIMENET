import { logger } from '../../utils/logger.js';
import Papa from 'papaparse';
import type { FileParser, ParsedChunk, ParserOptions } from '../types.js';
import { registerParser } from '../registry.js';

export const csvParser: FileParser = {
  mimeTypes: ['text/csv'],
  async parse(buffer: Buffer, opts: ParserOptions): Promise<ParsedChunk[]> {
    // The main embedding pipeline shouldn't call this for structured CSVs,
    // but we implement the interface to gracefully handle it if someone forces it through.
    const structuredData = await parseStructuredCsv(buffer);
    
    // Fallback: convert structured rows into a naive text representation for embedding
    // (though in practice, structured ingestion uses parseStructuredCsv directly instead)
    const textChunks: ParsedChunk[] = [];
    
    // Group rows into chunks of 10 for basic text search if needed
    for (let i = 0; i < structuredData.length; i += 10) {
      const batch = structuredData.slice(i, i + 10);
      const text = batch.map(row => Object.entries(row).map(([k, v]) => `${k}: ${v}`).join(', ')).join('\n');
      textChunks.push({
        text,
        metadata: {
          page: 1,
          totalPages: 1,
          chunkIndex: Math.floor(i / 10),
          fileName: opts.fileName,
          mimeType: 'text/csv',
          sourceId: opts.sourceId
        }
      });
    }
    
    return textChunks;
  }
};

/**
 * Parallel entry point specifically for structured tabular data.
 * Used by the structured data pipeline (e.g. CDR import) rather than the vector embedding pipeline.
 */
export async function parseStructuredCsv(buffer: Buffer): Promise<Record<string, string>[]> {
  const content = buffer.toString('utf-8');
  
  return new Promise((resolve, reject) => {
    Papa.parse<Record<string, string>>(content, {
      header: true,
      skipEmptyLines: true,
      complete: (results) => {
        if (results.errors.length > 0) {
          // Log errors but continue if data was parsed. 
          // For severe errors, we might want to reject, but PapaParse usually recovers well.
          logger.warn(results.errors, '[csv.parser] Parsing warnings:');
        }
        resolve(results.data);
      },
      error: (error: Error) => {
        reject(error);
      }
    });
  });
}

// Auto-register
registerParser(csvParser);
