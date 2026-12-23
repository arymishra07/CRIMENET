/**
 * The demo writes accounts, a case and files, so it only runs against services that are thrown away
 * afterwards. Everything here is refused rather than corrected.
 */
import { S3Client, ListBucketsCommand } from '@aws-sdk/client-s3';
import { Client } from 'pg';

export type Settings = Record<string, string | undefined>;

export const FIXTURE = 'fixture';
export const BUCKET = 'fixture-evidence';

const ADDRESSES = [
  'DATABASE_URL', 'S3_ENDPOINT', 'INNGEST_BASE_URL', 'DOCUMENT_ANALYSIS_SERVICE_URL', 'NER_SERVICE_URL', 'FACE_RECOGNITION_SERVICE_URL',
  'LEDGER_SERVICE_URL', 'NEO4J_URI', 'BETTER_AUTH_URL', 'CLIENT_URL', 'CORS_ORIGINS',
];
/** Settings that would reach an outside service, or add someone who is not part of the demo. */
const MUST_BE_EMPTY = [
  'LLM_API_KEY', 'LLM_BASE_URL', 'EMBEDDING_API_KEY', 'EMBEDDING_BASE_URL', 'PINECONE_API_KEY', 'RERANKER_BASE_URL', 'S3_PUBLIC_URL',
  'GOOGLE_CLIENT_ID', 'OIDC_ISSUER', 'BOOTSTRAP_ADMIN_EMAIL', 'EGRESS_ALLOWLIST', 'DIRECT_URL',
];

const isLoopback = (host: string) => host === 'localhost' || host === '[::1]' || /^127(\.\d{1,3}){3}$/.test(host);

/** Why these settings do not name a throwaway target. Empty: they do. Nothing is contacted. */
export function refusals(settings: Settings): string[] {
  const why: string[] = [];
  for (const key of ADDRESSES) {
    const value = settings[key];
    // An address that is left out would fall back to a default port, where a real stack may be listening.
    if (!value || !URL.canParse(value)) why.push(`${key} is not set to an address`);
    else if (!isLoopback(new URL(value).hostname)) why.push(`${key} is not on this computer`);
  }
  if (!isLoopback(settings.CLAMAV_HOST ?? '')) why.push('CLAMAV_HOST is not on this computer');
  if (why.length > 0) return why;

  const database = new URL(settings.DATABASE_URL!);
  if (database.pathname !== `/${FIXTURE}` || database.username !== FIXTURE) why.push(`DATABASE_URL does not name the database and user "${FIXTURE}"`);
  if (settings.S3_BUCKET !== BUCKET || settings.S3_ACCESS_KEY_ID !== FIXTURE) why.push(`the file store is not the bucket "${BUCKET}" of the user "${FIXTURE}"`);
  if (settings.CRIMENET_SKIP_DOTENV !== 'true') why.push('CRIMENET_SKIP_DOTENV is not true, so an .env file could add settings');
  if (settings.NODE_ENV !== 'development') why.push('NODE_ENV is not development');
  for (const key of MUST_BE_EMPTY) if (settings[key]) why.push(`${key} is set`);
  return why;
}

/** A fixture name on this computer can still be somebody's data. A new stack holds nothing at all. */
export async function assertEmpty(settings: Settings): Promise<void> {
  const db = new Client({ connectionString: settings.DATABASE_URL });
  await db.connect();
  try {
    const { rows } = await db.query<{ tables: number }>(`SELECT count(*)::int AS tables FROM information_schema.tables WHERE table_schema NOT IN ('pg_catalog', 'information_schema')`);
    if (rows[0]!.tables > 0) throw new Error('Refused: the database already holds tables, so it is not a new throwaway one.');
  } finally {
    await db.end();
  }
  const { Buckets = [] } = await storeOf(settings).send(new ListBucketsCommand({}));
  if (Buckets.length > 0) throw new Error('Refused: the file store already holds a bucket, so it is not a new throwaway one.');
}

export const storeOf = (settings: Settings) =>
  new S3Client({
    endpoint: settings.S3_ENDPOINT, region: settings.S3_REGION, forcePathStyle: true,
    credentials: { accessKeyId: settings.S3_ACCESS_KEY_ID!, secretAccessKey: settings.S3_SECRET_ACCESS_KEY! },
  });
