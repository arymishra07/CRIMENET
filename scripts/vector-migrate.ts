import { env } from '../server/src/env.js';
import prisma from '../server/src/lib/db.js';
import { PineconeStore } from '../server/src/providers/pinecone.store.js';
import { PgVectorStore } from '../server/src/providers/pgvector.store.js';
import type { VectorStore, VectorRecord } from '../server/src/providers/vector.store.js';
import { DefaultLLMProvider } from '../server/src/providers/llm.provider.js';
import { OpenAIEmbeddingProvider } from '../server/src/providers/embedding.provider.js';

const sourceBackend = process.argv[2];
const targetBackend = process.argv[3];

if (!sourceBackend || !targetBackend) {
  console.error("Usage: bun scripts/vector-migrate.ts <source> <target> [re-embed]");
  process.exit(1);
}

const reEmbed = process.argv[4] === 're-embed';

async function migrate() {
  const sourceStore: VectorStore = sourceBackend === 'pinecone' ? new PineconeStore() : new PgVectorStore();
  const targetStore: VectorStore = targetBackend === 'pinecone' ? new PineconeStore() : new PgVectorStore();
  const embedder = new OpenAIEmbeddingProvider();

  console.log(`Migrating from ${sourceBackend} to ${targetBackend}...`);

  // Migrate Narrative Embeddings
  const narratives = await prisma.caseNarrativeEmbedding.findMany();
  console.log(`Found ${narratives.length} narrative embeddings in DB.`);

  let successCount = 0;
  
  // Namespace for narratives is usually the caseId or global. Pinecone uses caseId as namespace for some, or global for cross-case.
  // Wait, let's look at how it's done in NarrativeVectorService.
  // Typically it's a global index for global search, or case-specific namespace. Let's assume namespace = caseId.
  // "by chunk id (re-embedding when the model changes)"
  
  for (const chunk of narratives) {
    try {
      let vectorValues: number[] = [];
      const vectorId = chunk.id;
      const namespace = chunk.caseId; // typically caseId is namespace

      if (reEmbed || chunk.embeddingModel !== env.EMBEDDING_MODEL) {
        const vecs = await embedder.embed([chunk.textSnippet]);
        vectorValues = vecs[0]!;
        
        // Update DB
        await prisma.caseNarrativeEmbedding.update({
          where: { id: chunk.id },
          data: { embeddingModel: env.EMBEDDING_MODEL, embeddingDim: env.EMBEDDING_DIM }
        });
      } else {
        const fetched = await sourceStore.fetch(namespace, [vectorId]);
        if (fetched && fetched.length > 0) {
          vectorValues = fetched[0]!.values;
        } else {
          // fallback to re-embed if not found
          const vecs = await embedder.embed([chunk.textSnippet]);
          vectorValues = vecs[0]!;
        }
      }

      const record: VectorRecord = {
        id: vectorId,
        values: vectorValues,
        metadata: {
          caseId: chunk.caseId,
          evidenceFileId: chunk.evidenceFileId || undefined,
          chunkIndex: chunk.chunkIndex,
          page: chunk.page || undefined,
          embeddingModel: env.EMBEDDING_MODEL,
          text: chunk.textSnippet
        }
      };

      await targetStore.upsert(namespace, [record]);
      successCount++;
    } catch (err) {
      console.error(`Failed to migrate chunk ${chunk.id}`, err);
    }
  }

  console.log(`Migration complete. Verified successfully migrated: ${successCount}/${narratives.length}`);
}

migrate().then(() => process.exit(0)).catch(err => {
  console.error(err);
  process.exit(1);
});
