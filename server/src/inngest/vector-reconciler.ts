import { withCaseData } from '../security/case-data.js';
import { AppError } from '../types/app-error.js';
import { inngest } from './client.js';
import prisma from '../lib/db.js';
import { getVectorStore } from '../providers/vector-store.factory.js';
import { OpenAIEmbeddingProvider } from '../providers/embedding.provider.js';
import { env } from '../env.js';
import { featureState } from '../config/features.js';
import { raiseSystemAlert } from '../insider/system-alert.js';

export const vectorReconciler = inngest.createFunction(
  {
    id: 'vector-reconciler',
    triggers: [{ cron: '*/5 * * * *' }] // every 5 minutes
  },
  async ({ step }) => {
    const BATCH_SIZE = 50;

    // 1. Process Narrative Embeddings
    const narrativeUpserted = await step.run('reconcile-narratives', async () => {
      if (!featureState(env, 'embeddings').configured) return 0;
      const tenMinsAgo = new Date(Date.now() - 10 * 60 * 1000);
      
      const pendingNarratives = await prisma.caseNarrativeEmbedding.findMany({
        where: {
          pineconeSyncedAt: null,
          updatedAt: { lte: tenMinsAgo }
        },
        orderBy: { updatedAt: 'asc' },
        take: BATCH_SIZE,
      });

      if (pendingNarratives.length === 0) return 0;

      const provider = new OpenAIEmbeddingProvider();
      const store = getVectorStore(); // Defaults to narrative/hybrid index
      const byCase = Map.groupBy(pendingNarratives, (row) => row.caseId);
      let indexed = 0;

      for (const [caseId, rows] of byCase) {
        const where = { id: { in: rows.map((row) => row.id) } };
        try {
          await withCaseData(caseId, async () => {
            const embeddings = await provider.embed(rows.map((row) => row.textSnippet));
            await store.upsert(`case:${caseId}`, rows.map((row, i) => ({
              id: row.id,
              values: embeddings[i]!,
              metadata: {
                caseId: row.caseId,
                evidenceFileId: row.evidenceFileId || undefined,
                chunkId: row.id,
                page: row.page || undefined,
                chunkIndex: row.chunkIndex,
                embeddingModel: row.embeddingModel,
              },
            })));
          });
        } catch (error) {
          if (!(error instanceof AppError && error.statusCode === 403)) throw error;
          // This case may not leave the network. It goes to the back, so it does not hold up the rest.
          await prisma.caseNarrativeEmbedding.updateMany({ where, data: { updatedAt: new Date() } });
          continue;
        }
        await prisma.caseNarrativeEmbedding.updateMany({ where, data: { pineconeSyncedAt: new Date() } });
        indexed += rows.length;
      }

      return indexed;
    });

    // 2. Process Face Embeddings
    const faceUpserted = await step.run('reconcile-faces', async () => {
      const tenMinsAgo = new Date(Date.now() - 10 * 60 * 1000);
      
      const pendingFaces = await prisma.faceEmbedding.findMany({
        where: {
          pineconeSyncedAt: null,
          updatedAt: { lte: tenMinsAgo },
          // face embeddings are already computed, just missing pinecone upsert! Wait, no embedding column exists in PG for faces!
        },
        take: BATCH_SIZE,
      });

      if (pendingFaces.length > 0) {
        // Embedding a face again needs the image, so a stuck one is reported rather than retried.
        for (const face of pendingFaces) {
          await raiseSystemAlert('FACE_INDEX_STUCK', 'HIGH', face.id, { faceEmbeddingId: face.id });
        }
      }

      return pendingFaces.length;
    });

    return { narrativeUpserted, faceUpserted };
  }
);
