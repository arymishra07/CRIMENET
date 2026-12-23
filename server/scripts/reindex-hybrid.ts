import prisma from '../src/lib/db.js';
import { getPineconeClient } from '../src/providers/pinecone.client.js';
import { env } from '../src/env.js';

/**
 * Re-indexes all existing case narratives into a new Hybrid Pinecone index.
 * Requires PINECONE_HYBRID_INDEX_NAME to be set.
 */
async function main() {
  if (!env.PINECONE_HYBRID_INDEX_NAME || !env.PINECONE_INDEX_NAME) {
    console.error('\nFatal: PINECONE_INDEX_NAME and PINECONE_HYBRID_INDEX_NAME must both be set.');
    process.exit(1);
  }

  console.log(`Starting hybrid reindex into ${env.PINECONE_HYBRID_INDEX_NAME}...`);
  const pc = getPineconeClient();
  const hybridIndex = pc.index(env.PINECONE_HYBRID_INDEX_NAME);
  const oldIndex = pc.index(env.PINECONE_INDEX_NAME);

  // Fetch all narrative embeddings from Postgres
  const records = await prisma.caseNarrativeEmbedding.findMany({
    select: {
      id: true,
      caseId: true,
      textSnippet: true,
    }
  });

  console.log(`Found ${records.length} narrative embeddings to reindex.`);

  const batchSize = 100;
  for (let i = 0; i < records.length; i += batchSize) {
    const batch = records.slice(i, i + batchSize);
    console.log(`Processing batch ${Math.floor(i / batchSize) + 1} of ${Math.ceil(records.length / batchSize)}...`);

    const byNamespace: Record<string, typeof batch> = {};
    for (const r of batch) {
      const ns = `case:${r.caseId}`;
      if (!byNamespace[ns]) byNamespace[ns] = [];
      byNamespace[ns].push(r);
    }

    for (const [namespace, items] of Object.entries(byNamespace)) {
      const ids = items.map(item => item.id);
      
      const fetchResponse = await oldIndex.namespace(namespace).fetch({ ids });
      
      const textsToEmbed: string[] = [];
      const validItems: typeof items = [];

      for (const item of items) {
        const originalRecord = fetchResponse.records[item.id];
        if (originalRecord && originalRecord?.values) {
          textsToEmbed.push(item.textSnippet);
          validItems.push(item);
        } else {
          console.warn(`Warning: Record ${item.id} not found in Pinecone, skipping.`);
        }
      }

      if (validItems.length === 0) continue;

      const sparseResult = await pc.inference.embed({
        model: 'pinecone-sparse-english-v0',
        inputs: textsToEmbed,
        parameters: { inputType: 'passage', truncate: 'END' }
      });

      const upsertBatch = validItems.map((item, idx) => {
        const originalRecord = fetchResponse.records[item.id];
        const sparseData = sparseResult.data[idx];

        if (sparseData?.vectorType !== 'sparse') {
          throw new Error('Unexpected sparse vector shape for document');
        }

        return {
          id: item.id,
          values: originalRecord?.values as number[],
          sparseValues: {
            indices: sparseData?.sparseIndices || [],
            values: sparseData?.sparseValues || []
          },
          // DO NOT copy old metadata directly as it might contain PII text!
          // Build strict new metadata.
          // Only the fields citations need are carried over; neither holds text from the file.
          metadata: {
             chunkId: item.id,
             caseId: item.caseId,
             ...(originalRecord?.metadata?.['evidenceFileId'] !== undefined && { evidenceFileId: originalRecord.metadata['evidenceFileId'] }),
             ...(originalRecord?.metadata?.['page'] !== undefined && { page: originalRecord.metadata['page'] }),
          }
        };
      });

      await hybridIndex.namespace(namespace).upsert({ records: upsertBatch });
    }
  }

  console.log('Hybrid reindex complete.');
}

main()
  .catch((err) => { console.error('\nFatal:', err); process.exit(1); })
  .finally(() => prisma.$disconnect());
