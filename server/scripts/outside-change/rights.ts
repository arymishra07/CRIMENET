/** What each account of the stack can and cannot do. */
import { GetObjectCommand, ListObjectsV2Command, PutObjectCommand, DeleteObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { Client } from 'pg';
import type { AccountSettings } from '../../src/direct-access/setup/account-settings.js';
import type { StackAddresses } from '../../src/direct-access/setup/apply.js';
import { DATABASE_ACCOUNTS } from '../../src/direct-access/setup/database-accounts.js';
import { keyOf, say, withAccount } from './stage.js';

async function inDatabase(name: string, password: string, may: string[], mayNot: string[]): Promise<void> {
  const db = new Client({ connectionString: withAccount(name, password), application_name: 'crimenet-server' });
  await db.connect();
  const wrong: string[] = [];
  for (const [statements, wanted] of [[may, true], [mayNot, false]] as const) {
    for (const statement of statements) {
      await db.query('BEGIN');
      const code = await db.query(statement).then(() => null, (error: { code?: string }) => error.code ?? 'failed');
      await db.query('ROLLBACK');
      // 42501: no right to it. Anything else would mean that it was stopped by luck.
      if (wanted ? code !== null : code !== '42501') wrong.push(`${statement.slice(0, 60)}: ${code ?? 'allowed'}`);
    }
  }
  await db.end();
  say(`${name}: ${may.length} things it needs, ${mayNot.length} it must not`, wrong.length === 0, wrong.join('; '));
}

export async function rights(settings: AccountSettings, { store, application }: StackAddresses): Promise<void> {
  const change = `UPDATE "evidence_file" SET "sha256Hash" = 'x'`;
  await inDatabase(DATABASE_ACCOUNTS.application, settings.APP_DB_PASSWORD, [
    `UPDATE "evidence_file" SET "processingStatus" = 'UPLOADED' WHERE "id" = 'b'`, `SELECT 1 FROM "evidence_version" WHERE "id" = 'b' FOR UPDATE`, `UPDATE "user" SET "name" = 'x'`,
    `DELETE FROM "case_assignment"`, `SELECT missing_direct_watch()`,
  ], [
    change, `DELETE FROM "evidence_file"`, `TRUNCATE "audit_log"`, `UPDATE "audit_log" SET "id" = 'x'`, `DELETE FROM "direct_record"`, `INSERT INTO "direct_account" VALUES ('x', 'DATABASE', 'x', 'PERSON')`,
    `ALTER TABLE "evidence_file" DISABLE TRIGGER direct_change`, `DROP TRIGGER direct_change ON "evidence_file"`, `ALTER TABLE "evidence_file" ADD "x" text`, `CREATE TABLE "x" ("x" text)`, `SET session_replication_role = replica`, `SET log_statement = 'none'`,
  ]);
  await inDatabase(DATABASE_ACCOUNTS.recorder, settings.RECORDER_DB_PASSWORD, [`SELECT 1 FROM "direct_row_change"`], [`SELECT 1 FROM "evidence_file"`, `SELECT 1 FROM "user"`, `DELETE FROM "direct_record"`]);
  await inDatabase(DATABASE_ACCOUNTS.backup, settings.BACKUP_DB_PASSWORD, [`SELECT 1 FROM "evidence_file"`, `SELECT 1 FROM "direct_record"`], [change, `INSERT INTO "direct_account" VALUES ('x', 'DATABASE', 'x', 'PERSON')`]);
  await inDatabase(DATABASE_ACCOUNTS.migration, settings.MIGRATION_DB_PASSWORD, [`CREATE TABLE "x" ("x" text)`, `ALTER TABLE "evidence_file" ADD "x" text`], [`DROP TABLE "direct_record"`, `SET log_statement = 'none'`]);

  const inStore = async (what: string, accessKeyId: string, secretAccessKey: string, wanted: string) => {
    const client = new S3Client({ endpoint: store.endpoint, region: store.region, forcePathStyle: true, credentials: { accessKeyId, secretAccessKey }, maxAttempts: 1 });
    const at = { Bucket: store.bucket, Key: keyOf('b') };
    const tries: Array<[string, () => Promise<unknown>]> = [
      ['read', () => client.send(new GetObjectCommand(at))], ['list', () => client.send(new ListObjectsV2Command({ Bucket: store.bucket }))],
      ['write', () => client.send(new PutObjectCommand({ ...at, Key: 'rights/x', Body: 'x' }))], ['delete', () => client.send(new DeleteObjectCommand({ ...at, Key: 'rights/x' }))],
      ...['intake', 'quarantine', 'working'].map((place): [string, () => Promise<unknown>] => [`delete-${place}`, () => client.send(new DeleteObjectCommand({ ...at, Key: `${place}/x/copy` }))]),
    ];
    const can: string[] = [];
    for (const [name, attempt] of tries) await attempt().then(() => can.push(name), () => undefined);
    say(`${what} can only: ${wanted}`, can.join(' ') === wanted, can.join(' '));
  };
  await inStore('store account of the application', application.name, application.secret, 'read list write delete-intake delete-quarantine delete-working');
  await inStore('store account of the document service', settings.S3_DOCUMENTS_ACCESS_KEY_ID, settings.S3_DOCUMENTS_SECRET_ACCESS_KEY, 'read list');
  await inStore('store account of backups', settings.S3_BACKUP_ACCESS_KEY_ID, settings.S3_BACKUP_SECRET_ACCESS_KEY, 'read list');
}
