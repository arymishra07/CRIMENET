import { Pool } from 'pg';
import type { LedgerSettings } from './config.js';

/** The ledger's Postgres pool, built from the validated settings (see config.ts). */
export function createPool(settings: Pick<LedgerSettings, 'databaseUrl'>): Pool {
  return new Pool({ connectionString: settings.databaseUrl, max: 5 });
}
