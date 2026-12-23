/** The accounts of the stack itself. All of them are set, or none: then everybody uses the one shared account. */
import { z } from 'zod';
import { OWN_ACCOUNT_KEYS } from '../../config/own-accounts.js';
import type { RawEnv } from '../../config/raw-env.js';

const secret = z.string().regex(/^[A-Za-z0-9_-]{16,128}$/, 'needs 16 or more letters and digits');
const name = z.string().regex(/^[A-Za-z0-9_-]{3,64}$/, 'may hold letters, digits, - and _ only');

const schema = z.object({
  APP_DB_PASSWORD: secret, MIGRATION_DB_PASSWORD: secret, RECORDER_DB_PASSWORD: secret, BACKUP_DB_PASSWORD: secret,
  S3_ROOT_ACCESS_KEY_ID: name, S3_ROOT_SECRET_ACCESS_KEY: secret,
  S3_DOCUMENTS_ACCESS_KEY_ID: name, S3_DOCUMENTS_SECRET_ACCESS_KEY: secret,
  S3_BACKUP_ACCESS_KEY_ID: name, S3_BACKUP_SECRET_ACCESS_KEY: secret,
});
export type AccountSettings = z.infer<typeof schema>;

export function accountSettings(raw: RawEnv): AccountSettings | null {
  if (OWN_ACCOUNT_KEYS.every((key) => !raw[key]?.trim())) return null;
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    throw new Error(`Separate accounts need all of their settings. ${parsed.error.issues
      .map((issue) => `${issue.path.join('.')}: ${raw[String(issue.path[0])] ? issue.message : 'not set'}`).join('; ')}`);
  }
  const { S3_ROOT_ACCESS_KEY_ID: root, S3_DOCUMENTS_ACCESS_KEY_ID: documents, S3_BACKUP_ACCESS_KEY_ID: backup } = parsed.data;
  if (new Set([raw.S3_ACCESS_KEY_ID, root, documents, backup]).size < 4) {
    throw new Error('S3_ACCESS_KEY_ID, S3_ROOT_ACCESS_KEY_ID, S3_DOCUMENTS_ACCESS_KEY_ID and S3_BACKUP_ACCESS_KEY_ID must be four different names.');
  }
  return parsed.data;
}
