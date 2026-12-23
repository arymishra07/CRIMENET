/** Sets up the separate accounts of the stack in the database and in the file store. May be run again at every start. */
import { Client } from 'pg';
import type { AccountSettings } from './account-settings.js';
import { applyDatabaseAccounts, canSignIn, DATABASE_ACCOUNTS, migrationAccountReady, register } from './database-accounts.js';
import { applyStoreAccounts, type StoreAdmin } from './store-admin.js';

export interface StackAddresses {
  /** Signs in as the owner of the database. */
  ownerUrl: string;
  store: { endpoint: string; region: string; bucket: string };
  application: { name: string; secret: string };
}

export async function withOwner<T>(ownerUrl: string, work: (db: Client) => Promise<T>): Promise<T> {
  const db = new Client({ connectionString: ownerUrl, application_name: 'crimenet-accounts' });
  await db.connect();
  try {
    return await work(db);
  } finally {
    await db.end();
  }
}

export const storeAdmin = (settings: AccountSettings, { store }: StackAddresses): StoreAdmin => ({
  ...store, rootKey: settings.S3_ROOT_ACCESS_KEY_ID, rootSecret: settings.S3_ROOT_SECRET_ACCESS_KEY,
});

/** The address for migrations: the owner until the tables were handed over once, the account for migrations from then on. */
export async function migrationUrl(settings: AccountSettings, ownerUrl: string): Promise<string> {
  const ready = await withOwner(ownerUrl, async (db) => (await migrationAccountReady(db)) && canSignIn(db, DATABASE_ACCOUNTS.migration, settings.MIGRATION_DB_PASSWORD));
  if (!ready) return ownerUrl;
  const url = new URL(ownerUrl);
  [url.username, url.password] = [DATABASE_ACCOUNTS.migration, settings.MIGRATION_DB_PASSWORD];
  return url.toString();
}

export async function applyAccounts(settings: AccountSettings, addresses: StackAddresses): Promise<void> {
  await applyStoreAccounts(storeAdmin(settings, addresses), settings, addresses.application);
  await withOwner(addresses.ownerUrl, async (db) => {
    await applyDatabaseAccounts(db, settings);
    await register(db, 'FILES', addresses.application.name, 'APPLICATION');
    await register(db, 'FILES', settings.S3_DOCUMENTS_ACCESS_KEY_ID, 'DOCUMENTS');
    await register(db, 'FILES', settings.S3_BACKUP_ACCESS_KEY_ID, 'BACKUP');
    await register(db, 'FILES', settings.S3_ROOT_ACCESS_KEY_ID, 'ROOT');
  });
}
