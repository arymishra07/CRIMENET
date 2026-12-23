import prisma from '../../lib/db.js';
import { getVectorStore } from '../../providers/vector-store.factory.js';
import { withCaseData } from '../../security/case-data.js';
import { OpenAIEmbeddingProvider } from '../../providers/embedding.provider.js';

export function embedAndIndexStep(input: { evidenceFileId: string; caseId: string }) {
  return withCaseData(input.caseId, () => embedAndIndex(input));
}

async function embedAndIndex(input: { evidenceFileId: string; caseId: string }) {
  const pendingNarratives = await prisma.caseNarrativeEmbedding.findMany({
    where: {
      evidenceFileId: input.evidenceFileId,
      pineconeSyncedAt: null,
    },
    orderBy: { chunkIndex: 'asc' }
  });

  if (pendingNarratives.length === 0) return 0;

  const provider = new OpenAIEmbeddingProvider();
  
  // We should batch this if there are too many chunks (e.g. > 100), but typically a file chunk size is manageable.
  // OpenAI handles up to 2048 inputs in one batch for text-embedding-3.
  const textsToEmbed = pendingNarratives.map(n => n.textSnippet);
  const embeddings = await provider.embed(textsToEmbed);

  const store = getVectorStore(); 
  
  const namespace = `case:${input.caseId}`;
  const records = pendingNarratives.map((row, i) => ({
    id: row.id,
    values: embeddings[i]!,
    metadata: {
      caseId: row.caseId,
      evidenceFileId: row.evidenceFileId || undefined,
      chunkId: row.id,
      page: row.page || undefined,
      chunkIndex: row.chunkIndex,
      embeddingModel: row.embeddingModel,
    }
  }));

  // Upsert to Pinecone
  await store.upsert(namespace, records);

  // Mark as synced
  await prisma.caseNarrativeEmbedding.updateMany({
    where: { id: { in: pendingNarratives.map(n => n.id) } },
    data: { pineconeSyncedAt: new Date() }
  });

  return pendingNarratives.length;
}
