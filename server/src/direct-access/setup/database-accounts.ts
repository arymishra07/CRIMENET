/** Accounts of the database, with the least rights that work. Run by the owner of the database, at set-up. */
import { createHash, createHmac, pbkdf2Sync, randomBytes } from 'crypto';
import { Client } from 'pg';
import type { AccountSettings } from './account-settings.js';

export const DATABASE_ACCOUNTS = {
  application: 'crimenet_app', migration: 'crimenet_migrate', recorder: 'crimenet_recorder', backup: 'crimenet_backup',
} as const;
const REPAIR = 'crimenet_repair';
const RECORDS = ['direct_account', 'direct_row_change', 'direct_record', 'direct_watch'];

const id = (name: string) => `"${name.replace(/"/g, '""')}"`;
const text = (value: string) => `'${value.replace(/'/g, "''")}'`;

/** What Postgres keeps of a password (RFC 5802). Sent instead of the password, so that the statement log never holds it. */
export function passwordVerifier(password: string, salt = randomBytes(16)): string {
  const salted = pbkdf2Sync(password, salt, 4096, 32, 'sha256');
  const key = (name: string) => createHmac('sha256', salted).update(name).digest();
  const stored = createHash('sha256').update(key('Client Key')).digest('base64');
  return `SCRAM-SHA-256$4096:${salt.toString('base64')}$${stored}:${key('Server Key').toString('base64')}`;
}

export async function canSignIn(db: Client, name: string, password: string): Promise<boolean> {
  const visitor = new Client({ host: db.host, port: db.port, database: db.database, user: name, password, ssl: db.ssl, application_name: 'crimenet-accounts' });
  return visitor.connect().then(async () => { await visitor.end(); return true; }, () => false);
}

/** Does nothing to an account that is already as it should be: every change to an account is recorded, and somebody has to look at it. */
async function putRole(db: Client, name: string, password: string | null): Promise<void> {
  const known = await db.query<{ plain: boolean }>(
    'SELECT NOT (rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls) AS plain FROM pg_roles WHERE rolname = $1', [name]);
  if (known.rows[0]?.plain && (password === null || await canSignIn(db, name, password))) return;
  await db.query(`${known.rowCount ? 'ALTER' : 'CREATE'} ROLE ${id(name)} ${password ? `LOGIN PASSWORD ${text(passwordVerifier(password))}` : 'NOLOGIN'}
    NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS`);
}

/** Tables, types and functions go to the account for migrations. The records about direct changes stay with the owner of the database. */
const HAND_OVER = `DO $$
DECLARE
  item record;
BEGIN
  FOR item IN
    SELECT format('ALTER TABLE %s OWNER TO ${DATABASE_ACCOUNTS.migration}', c.oid::regclass) AS command FROM pg_class c
    WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p', 'v', 'm') AND c.relowner <> '${DATABASE_ACCOUNTS.migration}'::regrole
      AND c.relname NOT IN (${RECORDS.map(text).join(', ')}) AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = c.oid AND d.deptype = 'e')
    UNION ALL
    SELECT format('ALTER TYPE %s OWNER TO ${DATABASE_ACCOUNTS.migration}', t.oid::regtype) FROM pg_type t
    WHERE t.typnamespace = 'public'::regnamespace AND t.typtype = 'e' AND t.typowner <> '${DATABASE_ACCOUNTS.migration}'::regrole
    UNION ALL
    SELECT format('ALTER FUNCTION %s OWNER TO ${DATABASE_ACCOUNTS.migration}', p.oid::regprocedure) FROM pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace AND p.prokind = 'f' AND p.proowner <> '${DATABASE_ACCOUNTS.migration}'::regrole
      AND (p.proname = 'direct_watch_list' OR p.proname !~ '(^|_)(direct|note_schema_change)') AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e')
  LOOP
    EXECUTE item.command;
  END LOOP;
END
$$`;

/** Added again at every set-up: a table made since then has to be covered too. */
async function grant(db: Client): Promise<void> {
  const { application, migration, recorder, backup } = DATABASE_ACCOUNTS;
  const watched = (await db.query<{ name: string; fixed: string }>('SELECT "name", "fixed" FROM direct_watch_list()')).rows;
  const all = watched.map((table) => id(table.name)).join(', ');
  const records = RECORDS.map(id).join(', ');
  for (const role of [application, REPAIR]) {
    await db.query(`GRANT USAGE ON SCHEMA public TO ${role}`);
    await db.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${role}`);
    await db.query(`GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${role}`);
    await db.query(`ALTER DEFAULT PRIVILEGES FOR ROLE ${migration} IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ${role}`);
    await db.query(`ALTER DEFAULT PRIVILEGES FOR ROLE ${migration} IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO ${role}`);
    await db.query(`REVOKE INSERT, UPDATE, DELETE ON ${records}, "_prisma_migrations" FROM ${role}`);
  }
  // The application writes these rows once. Of some it may later change the columns that are not fixed.
  await db.query(`REVOKE UPDATE, DELETE ON ${all} FROM ${application}`);
  for (const table of watched.filter((item) => item.fixed !== '*')) {
    const { rows } = await db.query<{ columns: string | null }>(
      `SELECT string_agg(quote_ident(attname), ', ') AS columns FROM pg_attribute
       WHERE attrelid = to_regclass($1) AND attnum > 0 AND NOT attisdropped AND attname <> ALL (string_to_array($2, ','))`,
      [`public.${id(table.name)}`, table.fixed]);
    if (rows[0]?.columns) await db.query(`GRANT UPDATE (${rows[0].columns}) ON ${id(table.name)} TO ${application}`);
  }
  // Numbering a new version locks the row, and a lock needs the right to change a column. A trigger still refuses the change.
  await db.query(`GRANT UPDATE ("version") ON "evidence_version" TO ${application}`);
  await db.query(`GRANT USAGE, CREATE ON SCHEMA public TO ${migration}`);
  await db.query(`GRANT SELECT, REFERENCES ON ${records} TO ${migration}`);
  await db.query(`GRANT USAGE ON SCHEMA public TO ${recorder}`);
  await db.query(`GRANT SELECT ON ${records} TO ${recorder}`);
  await db.query(`GRANT INSERT ON "direct_record" TO ${recorder}`);
  await db.query(`GRANT pg_read_all_data TO ${backup}`);
}

/** Statements of a person and of the owner are logged when they change something; those of the application only when they change a table. */
async function logStatements(db: Client, role: string, level: 'mod' | 'ddl'): Promise<void> {
  const { rowCount } = await db.query('SELECT 1 FROM pg_roles WHERE rolname = $1 AND $2 = ANY (rolconfig)', [role, `log_statement=${level}`]);
  if (!rowCount) await db.query(`ALTER ROLE ${id(role)} SET log_statement = '${level}'`);
}

export async function register(db: Client, store: 'DATABASE' | 'FILES', name: string, kind: string): Promise<void> {
  await db.query(`INSERT INTO "direct_account" ("id", "store", "name", "kind") VALUES (gen_random_uuid()::text, $1, $2, $3)
    ON CONFLICT ("store", "name") DO UPDATE SET "kind" = excluded."kind", "endedAt" = NULL
    WHERE "direct_account"."kind" <> excluded."kind" OR "direct_account"."endedAt" IS NOT NULL`, [store, name, kind]);
}

export async function applyDatabaseAccounts(db: Client, settings: AccountSettings): Promise<void> {
  const { application, migration, recorder, backup } = DATABASE_ACCOUNTS;
  const owner = (await db.query<{ name: string }>('SELECT session_user::text AS name')).rows[0]!.name;
  await putRole(db, application, settings.APP_DB_PASSWORD);
  await putRole(db, migration, settings.MIGRATION_DB_PASSWORD);
  await putRole(db, recorder, settings.RECORDER_DB_PASSWORD);
  await putRole(db, backup, settings.BACKUP_DB_PASSWORD);
  await putRole(db, REPAIR, null);
  await db.query('BEGIN');
  try {
    await register(db, 'DATABASE', application, 'APPLICATION');
    await register(db, 'DATABASE', migration, 'MIGRATION');
    await register(db, 'DATABASE', recorder, 'RECORDER');
    await register(db, 'DATABASE', backup, 'BACKUP');
    await register(db, 'DATABASE', owner, 'ROOT');
    await db.query(HAND_OVER);
    await grant(db);
    await db.query('COMMIT');
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  }
  await logStatements(db, application, 'ddl');
  await logStatements(db, recorder, 'ddl');
  await logStatements(db, migration, 'mod');
  await logStatements(db, owner, 'mod');
}

/** True once the tables belong to the account for migrations, so later migrations run with it. */
export async function migrationAccountReady(db: Client): Promise<boolean> {
  const { rows } = await db.query<{ ready: boolean }>(
    `SELECT coalesce((SELECT pg_get_userbyid(relowner) = $1 FROM pg_class WHERE oid = to_regclass('public.evidence_file')), false) AS ready`,
    [DATABASE_ACCOUNTS.migration]);
  return rows[0]!.ready;
}

/** `maintain` keeps the database running and reads no table; `repair` may also change rows, and every change is recorded with this account. */
export type PersonLevel = 'maintain' | 'repair';

export async function putPerson(db: Client, name: string, password: string, level: PersonLevel): Promise<void> {
  await putRole(db, name, password);
  await db.query(`GRANT pg_monitor, pg_maintain TO ${id(name)}`);
  await db.query(level === 'repair' ? `GRANT ${REPAIR} TO ${id(name)}` : `REVOKE ${REPAIR} FROM ${id(name)}`);
  await logStatements(db, name, 'mod');
  await register(db, 'DATABASE', name, 'PERSON');
}

/** The role is kept, so that old records still say its name. */
export async function endPerson(db: Client, name: string): Promise<boolean> {
  const { rowCount } = await db.query(
    `UPDATE "direct_account" SET "endedAt" = now() AT TIME ZONE 'UTC' WHERE "store" = 'DATABASE' AND "name" = $1 AND "kind" = 'PERSON' AND "endedAt" IS NULL`, [name]);
  if (!rowCount) return false;
  await db.query(`ALTER ROLE ${id(name)} NOLOGIN PASSWORD NULL`);
  await db.query('SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = $1', [name]);
  return true;
}
