/**
 * Personal accounts for people who have to work directly in the database or the file store.
 *   bun run accounts list
 *   bun run accounts add <name> [--level maintain|repair] [--only database|files]
 *   bun run accounts end <name>
 * Run where the owner's account and the root key are known: the set-up container. See docs/direct-access.md.
 */
import { randomBytes } from 'crypto';
import { env } from '../src/env.js';
import { readRawEnv } from '../src/config/raw-env.js';
import { accountSettings } from '../src/direct-access/setup/account-settings.js';
import { storeAdmin, withOwner } from '../src/direct-access/setup/apply.js';
import { endPerson, putPerson, register, type PersonLevel } from '../src/direct-access/setup/database-accounts.js';
import { changeGrants, listStoreAccounts, putStoreAccount, removeStoreAccount } from '../src/direct-access/setup/store-admin.js';

const raw = readRawEnv();
const settings = accountSettings(raw);
if (!settings) throw new Error('This stack has no separate accounts yet. Run `bun scripts/setup-env.ts --own-accounts` and start it again first.');
const ownerUrl = raw.DIRECT_URL || env.DATABASE_URL;
const admin = storeAdmin(settings, { ownerUrl, store: { endpoint: env.S3_ENDPOINT, region: env.S3_REGION, bucket: env.S3_BUCKET }, application: { name: '', secret: '' } });

const [command, name = ''] = process.argv.slice(2);
const option = (key: string) => { const at = process.argv.indexOf(`--${key}`); return at === -1 ? null : process.argv[at + 1] ?? ''; };
const only = option('only');
const level = option('level') ?? 'maintain';

if (command === 'list') {
  const rows = await withOwner(ownerUrl, async (db) => (await db.query('SELECT "store", "name", "kind", "endedAt" IS NOT NULL AS ended FROM "direct_account" ORDER BY "store", "name"')).rows);
  for (const row of rows) console.log(`${row.store}\t${row.name}\t${row.kind}${row.ended ? '\tended' : ''}`);
  process.exit(0);
}
if (!/^[a-z][a-z0-9_]{2,30}$/.test(name) || name.startsWith('crimenet') || name.startsWith('pg_')) throw new Error('Give a name of 3 to 31 small letters, digits or _, for one person. Names of the stack itself cannot be used.');
if (only !== null && only !== 'database' && only !== 'files') throw new Error('--only takes database or files.');
if (level !== 'maintain' && level !== 'repair') throw new Error('--level takes maintain or repair.');

if (command === 'add') {
  const [database, files] = [randomBytes(18).toString('hex'), randomBytes(18).toString('hex')];
  await withOwner(ownerUrl, async (db) => {
    if (only !== 'files') await putPerson(db, name, database, level as PersonLevel);
    if (only !== 'database') {
      await putStoreAccount(admin, name, files);
      await changeGrants(admin, [{ name, right: level === 'repair' ? 'REPAIR' : 'LIST' }]);
      await register(db, 'FILES', name, 'PERSON');
    }
  });
  console.log(`Shown once, give it only to this person:\n${only === 'files' ? '' : `Database account ${name}, password ${database}\n`}${only === 'database' ? '' : `File store account ${name}, password ${files}\n`}`);
} else if (command === 'end') {
  await withOwner(ownerUrl, async (db) => {
    const inDatabase = await endPerson(db, name);
    const inStore = (await listStoreAccounts(admin)).includes(name);
    if (inStore) {
      await changeGrants(admin, [], [name]);
      await removeStoreAccount(admin, name);
      await db.query(`UPDATE "direct_account" SET "endedAt" = now() AT TIME ZONE 'UTC' WHERE "store" = 'FILES' AND "name" = $1 AND "kind" = 'PERSON'`, [name]);
    }
    console.log(inDatabase || inStore ? `${name} can no longer sign in. Its name stays in the records.` : `There is no account ${name}.`);
  });
} else {
  throw new Error('Use list, add or end.');
}
