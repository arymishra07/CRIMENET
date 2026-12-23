import prisma from '../../lib/db.js';
import { extractEntitiesAndRelations } from '../../nlp/ner-client.service.js';
import { processExtractedRelations } from '../../nlp/relation-extraction.service.js';

export async function extractEntitiesStep(input: { evidenceFileId: string }) {
  const chunks = await prisma.caseNarrativeEmbedding.findMany({
    where: { evidenceFileId: input.evidenceFileId },
    orderBy: { chunkIndex: 'asc' }
  });

  const validChunks = chunks.filter(c => c.textSnippet && c.textSnippet.trim().length > 0);
  if (validChunks.length === 0) return 0;

  // Batch extract
  const texts = validChunks.map(c => ({ text: c.textSnippet, rulesOnly: c.sectionPath === 'form' }));
  const results = await extractEntitiesAndRelations(texts);

  // What an earlier run of this file found is replaced, not added to.
  await prisma.extractedRelation.deleteMany({ where: { evidenceFileId: input.evidenceFileId } });
  await prisma.extractedEntity.deleteMany({ where: { evidenceFileId: input.evidenceFileId } });

  let processedCount = 0;

  for (let i = 0; i < validChunks.length; i++) {
    const chunk = validChunks[i]!;
    const res = results[i];
    
    if (!res) continue;

    const extractedEntities = res.entities;
    const extractedRelations = processExtractedRelations(res.relations);

    // Save to new DB tables
    if (extractedEntities.length > 0) {
      await prisma.extractedEntity.createMany({
        data: extractedEntities.map(e => ({
          evidenceFileId: input.evidenceFileId,
          chunkId: chunk.id,
          label: e.label,
          text: e.text,
          normalized: e.normalized,
          start: e.start,
          end: e.end,
          confidence: e.confidence,
          source: e.source
        }))
      });
    }

    if (extractedRelations.length > 0) {
      await prisma.extractedRelation.createMany({
        data: extractedRelations.map(r => ({
          evidenceFileId: input.evidenceFileId,
          chunkId: chunk.id,
          subject: r.subject,
          predicate: r.predicate,
          object: r.object,
          confidence: r.confidence,
          evidenceSpan: r.evidenceSpan
        }))
      });
    }

    // Notice we NO LONGER save extractedEntities to CaseNarrativeEmbedding directly,
    // which prevents them from being written to Pinecone metadata.
    // We just update the chunk to mark it processed.
    
    processedCount++;
  }

  return processedCount;
}
