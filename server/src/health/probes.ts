/** The real dependencies of a running server. */
import { S3Client, HeadBucketCommand } from '@aws-sdk/client-s3';
import { env } from '../env.js';
import { safeFetch } from '../utils/fetch.js';
import prisma from '../lib/db.js';
import neo4jDriver from '../graph/neo4j.client.js';
import { getVectorStore } from '../providers/vector-store.factory.js';
import { featureReport } from '../config/features.js';
import { NOT_STARTED, isStarted } from '../config/optional-parts.js';
import { pingVirusScanner } from '../evidence/virus-scan.js';
import type { ReadinessInput } from './readiness.js';
import { directAccessNote } from '../direct-access/accounts.js';
import { secretStates } from './secret-age.js';

async function http(base: string, path: string): Promise<void> {
  const res = await safeFetch(`${base.replace(/\/$/, '')}${path}`, { signal: AbortSignal.timeout(3000) });
  if (!res.ok) throw new Error(`${path} returned ${res.status}`);
}

export function readinessInput(): ReadinessInput {
  return {
    services: {
      postgres: () => prisma.$queryRaw`SELECT 1`,
      neo4j: async () => {
        const session = neo4jDriver.session();
        try {
          await session.run('RETURN 1');
        } finally {
          await session.close();
        }
      },
      object_store: () =>
        new S3Client({
          endpoint: env.S3_ENDPOINT,
          region: env.S3_REGION,
          forcePathStyle: env.S3_FORCE_PATH_STYLE,
          credentials: { accessKeyId: env.S3_ACCESS_KEY_ID, secretAccessKey: env.S3_SECRET_ACCESS_KEY },
        }).send(new HeadBucketCommand({ Bucket: env.S3_BUCKET })),
      vector_store: () => getVectorStore().stats('__health__'),
      ledger: () => http(env.LEDGER_SERVICE_URL, '/health'),
      inngest: () => http(env.INNGEST_BASE_URL, '/health'),
      ...(isStarted(env, 'names') ? { ner: () => http(env.NER_SERVICE_URL, '/readyz') } : {}),
      ...(isStarted(env, 'faces') ? { face: () => http(env.FACE_RECOGNITION_SERVICE_URL, '/healthz') } : {}),
      documents: () => http(env.DOCUMENT_ANALYSIS_SERVICE_URL, '/healthz'),
      // Without one every new file stays locked. The local stack has none and names none.
      ...(env.CLAMAV_HOST ? { virus_scanner: () => pingVirusScanner(env.CLAMAV_HOST!) } : {}),
    },
    features: featureReport(env),
    notes: {
      direct_changes: isStarted(env, 'recorder') ? directAccessNote : async () => NOT_STARTED.recorder,
      ...(isStarted(env, 'names') ? {} : { names: async () => 'not started on this computer' }),
      ...(isStarted(env, 'faces') ? {} : { faces: async () => 'not started on this computer' }),
    },
    secrets: secretStates(env),
  };
}
