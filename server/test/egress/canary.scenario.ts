/**
 * Runs every path that hands case data to another machine, with invented canary strings. Started by
 * `outbound.test.ts` in its own process, whose proxy is a recording server: whatever leaves arrives there.
 * Prints one line, `OUTCOMES {...}`: for each path "sent" or the reason it stopped.
 */
import { expect, it, mock } from 'bun:test';
import crypto from 'node:crypto';

const CASE = 'canary-case-id';
const TEXT = 'canary-text';
const HASH = crypto.createHash('sha256').update(TEXT).digest('hex');
const chunk = {
  id: 'canary-chunk', caseId: CASE, evidenceFileId: 'canary-file-id', textSnippet: TEXT, chunkIndex: 0, page: 1,
  embeddingModel: 'fake', updatedAt: new Date(0),
};
const thread = {
  id: 'canary-thread', caseId: CASE, summary: null,
  messages: Array.from({ length: 21 }, (_, i) => ({ id: `m${i}`, role: 'user', content: TEXT })),
};
const rows: Record<string, unknown> = {
  'case.findUnique': { classification: 'SENSITIVE' },
  'caseNarrativeEmbedding.findMany': [chunk],
  'chatThread.findMany': [thread],
  'caseFact.create': { id: 'canary-fact' },
};
/** Any other query finds nothing. */
const table = (name: string) =>
  new Proxy({}, { get: (_t, method: string) => async () => rows[`${name}.${method}`] ?? (method === 'findMany' ? [] : method === 'updateMany' ? { count: 0 } : null) });
mock.module('../../src/lib/db.js', () => ({
  default: new Proxy({}, { get: (_t, name: string) => (name === 'then' ? undefined : table(name)) }),
}));

// The real client, sent to a plain http address: inside an https tunnel the recorder could not read anything.
const pinecone = { ...(await import('@pinecone-database/pinecone')) };
mock.module('@pinecone-database/pinecone', () => ({
  ...pinecone,
  Pinecone: class extends pinecone.Pinecone {
    constructor(options: ConstructorParameters<typeof pinecone.Pinecone>[0]) {
      super({ ...options!, controllerHostUrl: Bun.env.PINECONE_TEST_ADDRESS! });
    }
  },
}));

const { withCaseData } = await import('../../src/security/case-data.js');
const { runTextLlm, runStructuredLlm } = await import('../../src/lib/llm-harness.js');
const { embedAndIndexStep } = await import('../../src/inngest/steps/embed-index.step.js');
const { vectorReconciler } = await import('../../src/inngest/vector-reconciler.js');
const { memoryConsolidationJob } = await import('../../src/memory/memory-consolidation.job.js');
const { DefaultMemoryStore } = await import('../../src/memory/memory-store.js');
const { searchCaseNarrative } = await import('../../src/vector-search/narrative-vector.service.js');
const { upsertFaceVector } = await import('../../src/vector-search/face-vector.service.js');
const { getVectorStore } = await import('../../src/providers/vector-store.factory.js');
const { HttpRerankerProvider } = await import('../../src/providers/reranker.provider.js');
const { inngest } = await import('../../src/inngest/client.js');
const { extractEntitiesAndRelations } = await import('../../src/nlp/ner-client.service.js');
const { transliterateIndicToLatin } = await import('../../src/nlp/transliterate.service.js');
const { detectAndEmbed } = await import('../../src/face-recognition/face-service.client.js');
const { extractPages } = await import('../../src/parsers/pdf/extract-pages.js');
const { rawChunk } = await import('../../src/parsers/index.js');
const { embedInvisibleWatermark, renderTile } = await import('../../src/dlp/watermark.service.js');
const { anchorOnLedger } = await import('../../src/ledger/ledger-client.service.js');
const { ledgerRead } = await import('../../src/ledger/ledger-read.js');
const { claudeReader } = await import('../../src/providers/claude.provider.js');
const { ask } = await import('../../src/second-reader/ask.js');
const { z } = await import('zod');

const step = { run: (_name: string, work: () => unknown) => work() };
const runJob = (job: unknown) => (job as { fn: (context: unknown) => Promise<unknown> }).fn({ step, event: { data: {} } });
const picture = Buffer.from('canary-picture');
const page = { document: { text: TEXT }, question: 'q', schema: z.object({ ok: z.boolean() }), effort: 'low' as const, maxTokens: 100 };

const paths: Record<string, () => Promise<unknown>> = {
  'embedding job': () => embedAndIndexStep({ evidenceFileId: 'canary-file-id', caseId: CASE }),
  'vector retry job': () => runJob(vectorReconciler),
  'nightly chat summary': () => runJob(memoryConsolidationJob),
  'case chat': () => withCaseData(CASE, () => runTextLlm({ prompt: '{q}', input: { q: TEXT }, context: 'test' })),
  'structured answer': () => withCaseData(CASE, () => runStructuredLlm({ prompt: '{q}', input: { q: TEXT }, schema: z.object({ ok: z.boolean() }), context: 'test' })),
  'chat without a case': () => runTextLlm({ prompt: '{q}', input: { q: TEXT }, context: 'test' }),
  'search by meaning': () => searchCaseNarrative(CASE, { retrievalQuery: TEXT, rerankQuery: TEXT }),
  'memory note': () => new DefaultMemoryStore().addFact(CASE, 'u', { kind: 'OBSERVATION' as never, content: TEXT, sourceType: 'USER' as never, sourceRef: {} }),
  'memory search': () => new DefaultMemoryStore().searchFacts(CASE, TEXT),
  'reranker': () => withCaseData(CASE, () => new HttpRerankerProvider().rerank(TEXT, [TEXT], 1)),
  'face vector': () => upsertFaceVector('canary-face', [0.5], { caseId: CASE }),
  'vector deletion': () => getVectorStore().delete(`case:${CASE}`, ['canary-chunk']),
  'queued job': () => inngest.send({ name: 'evidence.received', data: { caseId: CASE, fileName: 'canary-name.pdf' } }),
  'names service': () => extractEntitiesAndRelations([TEXT], 1),
  'transliteration': () => transliterateIndicToLatin('राम canary'),
  'face service': () => detectAndEmbed(picture, 'canary-name.jpg', 'image/jpeg'),
  'pdf reading': () => extractPages(picture),
  'picture reading': () => rawChunk({ buffer: picture, fileName: 'canary-name.jpg', mimeType: 'image/jpeg' } as never),
  'page picture': () => renderTile({ storageKey: 'canary-key', page: 1, watermarkText: 'canary-officer' }),
  'watermark': () => embedInvisibleWatermark(picture, 'canary-mark'),
  'ledger entry': () => anchorOnLedger({ type: 'EVIDENCE_HASH', resourceType: 'EvidenceFile', resourceId: 'canary-file-id', payloadHash: HASH }),
  'ledger read': () => ledgerRead('/anchor/canary-entry'),
  'second reader': () => ask({
    part: 'bill-fields', caseId: CASE, evidenceFileId: 'canary-file-id', page: 1, target: 'page', source: TEXT, officerId: 'u',
    prepare: async () => ({ ...page, check: () => ({ result: {}, dropped: 0 }) }),
  }),
  // Around its own gate, to show that the recorder sees this provider too.
  'library of the second reader': () => withCaseData(CASE, () => claudeReader().read({ ...page, region: 'us' })),
};

it('tries every path', async () => {
  const outcomes: Record<string, string> = {};
  for (const [name, run] of Object.entries(paths)) {
    outcomes[name] = await run().then(
      () => 'done',
      (error: unknown) => `stopped: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  console.log(`OUTCOMES ${JSON.stringify(outcomes)}`);
  expect(Object.keys(outcomes)).toHaveLength(Object.keys(paths).length);
}, 90_000);
