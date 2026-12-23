/**
 * CaseNarrativeEmbedding repository — Postgres interactions for the
 * `case_narrative_embedding` table.
 *
 * Each row represents one text chunk produced by the parser pipeline.
 * The row's `id` IS the Pinecone vector ID — no separate mapping table.
 * `pineconeSyncedAt` is null while the embedding job is in flight and
 * is set to the current timestamp once the vector is confirmed in Pinecone.
 */

import prisma from '../lib/db.js';
import { Prisma } from '../generated/prisma/client.js';

// ---------------------------------------------------------------------------
// Input types
// ---------------------------------------------------------------------------

import type { ExtractedEntity } from '../nlp/ner-client.service.js';

export interface CreateNarrativeEmbeddingInput {
  /** Will be used as both PG PK and the Pinecone vector ID. */
  id: string;
  caseId: string;
  evidenceFileId: string;
  /** The text snippet that was embedded. Stored for audit / display purposes. */
  textSnippet: string;
  
  chunkIndex: number;
  page?: number | null;
  contentHash: string;
  embeddingModel: string;
  embeddingDim: number;
  startOffset?: number | null;
  endOffset?: number | null;
  sectionPath?: string | null;

  extractedEntities?: ExtractedEntity[];
  recognizedFields?: any;
  unrecognizedFields?: any;
}

// ---------------------------------------------------------------------------
// Repository functions
// ---------------------------------------------------------------------------

/**
 * Insert multiple narrative embedding rows in a single transaction.
 * Returns the created rows (with their IDs) so the service can use them
 * as Pinecone vector IDs.
 */
export async function batchCreateNarrativeEmbeddings(
  rows: CreateNarrativeEmbeddingInput[],
) {
  // Prisma doesn't support bulk createMany + returning in one call,
  // so we use createManyAndReturn (Prisma 5.14+ / Prisma 7).
  return prisma.caseNarrativeEmbedding.createManyAndReturn({
    data: rows.map((r) => ({
      id:            r.id,
      caseId:        r.caseId,
      evidenceFileId: r.evidenceFileId,
      textSnippet:   r.textSnippet,
      chunkIndex:    r.chunkIndex,
      page:          r.page,
      contentHash:   r.contentHash,
      embeddingModel: r.embeddingModel,
      embeddingDim:  r.embeddingDim,
      startOffset:   r.startOffset,
      endOffset:     r.endOffset,
      sectionPath:   r.sectionPath,
      extractedEntities: r.extractedEntities !== undefined
        // Prisma's Json field expects InputJsonValue, not a typed array subtype.
        // The runtime value is identical — only the static type differs.
        ? (r.extractedEntities as unknown as Prisma.InputJsonValue)
        : undefined,
      pineconeSyncedAt: null, // null = "processing" â€” honest UI state
      recognizedFields: r.recognizedFields !== undefined ? r.recognizedFields : undefined,
      unrecognizedFields: r.unrecognizedFields !== undefined ? r.unrecognizedFields : undefined,
    })),
  });
}

/**
 * Stamp `pineconeSyncedAt` on the given embedding rows to confirm
 * the vectors are live in Pinecone.
 */
export async function markEmbeddingsSynced(ids: string[]): Promise<void> {
  await prisma.caseNarrativeEmbedding.updateMany({
    where: { id: { in: ids } },
    data:  { pineconeSyncedAt: new Date() },
  });
}
