import prisma from '../../lib/db.js';
import { randomUUID } from 'crypto';
import { rawChunk } from '../../parsers/index.js';
import { usePdf } from '../../parsers/pdf/chunk-pages.js';
import { readWorkingCopy } from '../../evidence/copies/working-copy.js';
import { typeOfTable } from '../../importers/good-rows.js';
import { openTextTable } from '../../importers/read-text-table.js';
import { forgetReading, wholeReading } from '../../evidence/page-readings.js';
import { batchCreateNarrativeEmbeddings } from '../../repositories/narrative-embedding.repository.js';
import { computeContentHash } from '../../providers/embedding.provider.js';
import { env } from '../../env.js';
import type { ParsedChunk } from '../../parsers/types.js';

export async function chunkAndPersistStep(input: {
  evidenceFileId: string;
  caseId: string;
  fileName: string;
  mimeType: string;
}) {
  const options = { fileName: input.fileName, mimeType: input.mimeType, sourceId: input.evidenceFileId };
  const read = input.mimeType === 'application/pdf' ? await wholeReading(input.evidenceFileId) : null;
  const bytes = read ? null : await readWorkingCopy(input.evidenceFileId);
  const chunks = read ? await usePdf(read, options) : await rawChunk({ ...options, buffer: bytes! });
  if (bytes && input.mimeType === 'text/plain') await noteTable(input.evidenceFileId, bytes);
  const count = await persistChunks(input, chunks);
  if (read) await forgetReading(input.evidenceFileId);
  return count;
}

/** A statement or a call list saved as .txt is read as text, and its rows can be imported as well. */
async function noteTable(evidenceFileId: string, bytes: Buffer): Promise<void> {
  // A text that cannot be opened as a table holds none. It has been read as a text by now.
  const foundTable = await Promise.resolve().then(() => typeOfTable(openTextTable(bytes))).catch(() => null);
  await prisma.evidenceFile.update({ where: { id: evidenceFileId }, data: { foundTable } });
}

async function persistChunks(input: { evidenceFileId: string; caseId: string }, chunks: ParsedChunk[]): Promise<number> {
  if (!chunks || chunks.length === 0) return 0;

  // Persist directly to CaseNarrativeEmbedding without extracting entities yet.
  const rows = chunks.map((chunk, i) => ({
    id: randomUUID(), // PG PK = Pinecone vector ID
    caseId: input.caseId,
    evidenceFileId: input.evidenceFileId,
    textSnippet: chunk.text,
    recognizedFields: chunk.metadata.recognizedFields || {},
    unrecognizedFields: chunk.metadata.unrecognizedFields || {},
    chunkIndex: i,
    page: chunk.metadata.page,
    contentHash: computeContentHash(chunk.text),
    embeddingModel: env.EMBEDDING_MODEL || 'text-embedding-3-small',
    embeddingDim: env.EMBEDDING_DIM || 1536,
    startOffset: chunk.metadata.startOffset,
    endOffset: chunk.metadata.endOffset,
    sectionPath: chunk.metadata.sectionPath,
  }));

  // Reading a file again must not add its text twice. Unchanged text keeps its ids, which
  // answers already given point to.
  const where = { evidenceFileId: input.evidenceFileId };
  const before = await prisma.caseNarrativeEmbedding.findMany({
    where,
    select: { contentHash: true },
    orderBy: { chunkIndex: 'asc' },
  });
  if (before.length === rows.length && before.every((row, i) => row.contentHash === rows[i]!.contentHash)) {
    return rows.length;
  }
  if (before.length > 0) await prisma.caseNarrativeEmbedding.deleteMany({ where });

  await batchCreateNarrativeEmbeddings(rows);
  return rows.length;
}
