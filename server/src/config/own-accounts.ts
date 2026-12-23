/** Settings of the separate accounts, see docs/direct-access.md. Without other imports: scripts/setup-env.ts runs before anything is installed. */
export const OWN_ACCOUNT_KEYS = [
  'APP_DB_PASSWORD', 'MIGRATION_DB_PASSWORD', 'RECORDER_DB_PASSWORD', 'BACKUP_DB_PASSWORD', 'S3_ROOT_ACCESS_KEY_ID', 'S3_ROOT_SECRET_ACCESS_KEY',
  'S3_DOCUMENTS_ACCESS_KEY_ID', 'S3_DOCUMENTS_SECRET_ACCESS_KEY', 'S3_BACKUP_ACCESS_KEY_ID', 'S3_BACKUP_SECRET_ACCESS_KEY',
];
