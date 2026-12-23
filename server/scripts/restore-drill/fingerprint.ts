/** What a database and a file store hold, as counts and hashes, so that two states can be compared. */
import { GetObjectCommand, ListObjectsV2Command, type S3Client } from '@aws-sdk/client-s3';
import { createHash } from 'node:crypto';
import { Client } from 'pg';

export interface Fingerprint {
  /** Table to number of rows and a hash of all of them. */
  tables: Record<string, { rows: number; hash: string }>;
  /** Constraints, indexes, triggers and functions: the rules are part of what has to come back. */
  rules: { count: number; hash: string };
  sequences: Record<string, string | null>;
}

const RULES = `
  SELECT 'constraint ' || conrelid::regclass || ' ' || conname || ' ' || pg_get_constraintdef(oid) AS rule FROM pg_constraint WHERE connamespace = 'public'::regnamespace
  UNION ALL SELECT 'index ' || indexdef FROM pg_indexes WHERE schemaname = 'public'
  UNION ALL SELECT 'trigger ' || tgenabled::text || pg_get_triggerdef(oid) FROM pg_trigger WHERE NOT tgisinternal
  UNION ALL SELECT 'function ' || pg_get_functiondef(p.oid) FROM pg_proc p WHERE pronamespace = 'public'::regnamespace AND prokind = 'f'
    AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e')
  UNION ALL SELECT 'extension ' || extname || ' ' || extversion FROM pg_extension`;

const sha256 = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex');

export async function fingerprint(address: string): Promise<Fingerprint> {
  const db = new Client({ connectionString: address });
  await db.connect();
  try {
    const tables: Fingerprint['tables'] = {};
    const { rows: names } = await db.query<{ name: string }>(`SELECT quote_ident(tablename) AS name FROM pg_tables WHERE schemaname = 'public' ORDER BY 1`);
    for (const { name } of names) {
      const { rows } = await db.query<{ rows: number; hash: string }>(`SELECT count(*)::int AS rows, md5(coalesce(string_agg(t::text, E'\\n' ORDER BY t::text COLLATE "C"), '')) AS hash FROM ${name} t`);
      tables[name] = rows[0]!;
    }
    const { rows: rules } = await db.query<{ rule: string }>(RULES);
    const { rows: sequences } = await db.query<{ name: string; last: string | null }>(`SELECT sequencename AS name, last_value::text AS last FROM pg_sequences WHERE schemaname = 'public'`);
    return {
      tables,
      rules: { count: rules.length, hash: sha256(rules.map(({ rule }) => rule).sort().join('\n')) },
      sequences: Object.fromEntries(sequences.map(({ name, last }) => [name, last])),
    };
  } finally {
    await db.end();
  }
}

export interface StoredFile { key: string; type: string; size: number; sha256: string }

export async function* filesOf(store: S3Client, bucket: string): AsyncGenerator<StoredFile & { bytes: Uint8Array }> {
  let next: string | undefined;
  do {
    const page = await store.send(new ListObjectsV2Command({ Bucket: bucket, ContinuationToken: next }));
    for (const { Key: key } of page.Contents ?? []) {
      const { Body, ContentType: type = '' } = await store.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
      const bytes = await Body!.transformToByteArray();
      yield { key: key!, type, size: bytes.length, sha256: sha256(bytes), bytes };
    }
    next = page.NextContinuationToken;
  } while (next);
}

export async function listFiles(store: S3Client, bucket: string): Promise<StoredFile[]> {
  const found: StoredFile[] = [];
  for await (const { key, type, size, sha256: hash } of filesOf(store, bucket)) found.push({ key, type, size, sha256: hash });
  return found.sort((a, b) => (a.key < b.key ? -1 : 1));
}

/** Everything that is not the same, in words. Empty: the two states agree. */
export function differences(before: Fingerprint, after: Fingerprint): string[] {
  const wrong: string[] = [];
  for (const name of new Set([...Object.keys(before.tables), ...Object.keys(after.tables)])) {
    const [was, is] = [before.tables[name], after.tables[name]];
    if (!was || !is) wrong.push(`table ${name} is ${is ? 'new' : 'missing'}`);
    else if (was.rows !== is.rows) wrong.push(`table ${name}: ${was.rows} rows before, ${is.rows} after`);
    else if (was.hash !== is.hash) wrong.push(`table ${name}: the rows are not the same`);
  }
  if (before.rules.hash !== after.rules.hash) wrong.push(`rules of the database: ${before.rules.count} before, ${after.rules.count} after, not the same`);
  if (JSON.stringify(before.sequences) !== JSON.stringify(after.sequences)) wrong.push('counters of the database are not the same');
  return wrong;
}

export function fileDifferences(before: StoredFile[], after: StoredFile[]): string[] {
  const now = new Map(after.map((file) => [file.key, file]));
  const wrong = before.filter((file) => {
    const found = now.get(file.key);
    now.delete(file.key);
    return !found || found.sha256 !== file.sha256 || found.type !== file.type;
  }).map(({ key }) => `file ${key} is missing or changed`);
  return [...wrong, ...[...now.keys()].map((key) => `file ${key} is new`)];
}
