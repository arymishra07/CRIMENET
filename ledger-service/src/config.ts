/**
 * Ledger-service settings — the ONLY ledger file that reads the process environment.
 *
 * Load order (first value wins; a real environment variable always wins):
 *   real environment -> ledger-service/.env -> <repo>/.env (shared root file from .env.example).
 * Set CRIMENET_SKIP_DOTENV=true to read only the real environment (tests).
 *
 * `loadLedgerSettings()` exits the process with code 1 and a list naming every bad variable.
 * Values are never printed.
 */
import dotenv from 'dotenv';
import path from 'node:path';

export const PLACEHOLDER = 'REPLACE_ME';
export const DEV_ONLY_PREFIX = 'dev-only-';

/** Every variable this service reads (documented in `.env.example`, guarded by tests). */
export const LEDGER_ENV_KEYS = [
  'LEDGER_DATABASE_URL', 'DATABASE_URL', 'INTERNAL_SERVICE_KEY', 'INTERNAL_SERVICE_KEY_PREVIOUS', 'LEDGER_PORT', 'PORT', 'ALLOWED_ORIGIN',
  'LEDGER_KEY_FILE', 'LEDGER_KEY_ID', 'LEDGER_EXTERNAL', 'TSA_URL', 'IMMUDB_HOST', 'NBF_ENDPOINT', 'NBF_API_KEY',
  'NODE_ENV', 'CRIMENET_SKIP_DOTENV',
] as const;

export const EXTERNAL_MODES = ['none', 'rfc3161', 'immudb', 'nbf'] as const;
export type ExternalMode = (typeof EXTERNAL_MODES)[number];

export interface LedgerSettings {
  databaseUrl: string;
  internalServiceKey: string;
  /** The key before the present one, accepted as well while the key is being changed. */
  previousServiceKey?: string;
  port: number;
  allowedOrigin: string;
  /** Path to the 32-byte hex Ed25519 seed; unset = a dev key is generated (not allowed in production). */
  keyFile?: string;
  keyId: string;
  external: ExternalMode;
  tsaUrl?: string;
  immudbHost?: string;
  nbfEndpoint?: string;
  nbfApiKey?: string;
  nodeEnv: string;
}

export type ParseResult = { ok: true; settings: LedgerSettings } | { ok: false; errors: string[] };

type Raw = Record<string, string | undefined>;

function clean(raw: Raw, key: string): string | undefined {
  const v = raw[key]?.trim();
  return !v || v === PLACEHOLDER ? undefined : v;
}

function hasProtocol(value: string, protocols: string[]): boolean {
  try {
    return protocols.includes(new URL(value).protocol);
  } catch {
    return false;
  }
}

/** Pure parser: no I/O, no process access. Error messages name variables only. */
export function parseLedgerSettings(raw: Raw): ParseResult {
  const errors: string[] = [];
  const nodeEnv = clean(raw, 'NODE_ENV') ?? 'development';

  const dbKey = clean(raw, 'LEDGER_DATABASE_URL') ? 'LEDGER_DATABASE_URL' : clean(raw, 'DATABASE_URL') ? 'DATABASE_URL' : undefined;
  const databaseUrl = dbKey ? clean(raw, dbKey)! : '';
  if (!dbKey) errors.push('LEDGER_DATABASE_URL: required, not set (DATABASE_URL is accepted as a fallback)');
  else if (!hasProtocol(databaseUrl, ['postgres:', 'postgresql:'])) errors.push(`${dbKey}: invalid: must be a postgres:// or postgresql:// URL`);

  const internalServiceKey = clean(raw, 'INTERNAL_SERVICE_KEY') ?? '';
  if (!internalServiceKey) errors.push('INTERNAL_SERVICE_KEY: required, not set (must equal the server value)');

  const previousServiceKey = clean(raw, 'INTERNAL_SERVICE_KEY_PREVIOUS');

  const portKey = clean(raw, 'LEDGER_PORT') ? 'LEDGER_PORT' : 'PORT';
  const portRaw = clean(raw, portKey) ?? '3002';
  const port = Number(portRaw);
  if (!/^\d+$/.test(portRaw) || port < 1 || port > 65535) errors.push(`LEDGER_PORT: invalid: must be an integer 1-65535 (read from ${portKey})`);

  const allowedOrigin = clean(raw, 'ALLOWED_ORIGIN') ?? 'http://localhost:4000';
  if (!hasProtocol(allowedOrigin, ['http:', 'https:'])) errors.push('ALLOWED_ORIGIN: invalid: must be an http(s) origin');

  const externalRaw = (clean(raw, 'LEDGER_EXTERNAL') ?? 'none').toLowerCase();
  const external = (EXTERNAL_MODES as readonly string[]).includes(externalRaw) ? (externalRaw as ExternalMode) : 'none';
  if (external !== externalRaw) errors.push(`LEDGER_EXTERNAL: invalid: must be one of ${EXTERNAL_MODES.join(', ')}`);

  const tsaUrl = clean(raw, 'TSA_URL');
  const immudbHost = clean(raw, 'IMMUDB_HOST');
  const nbfEndpoint = clean(raw, 'NBF_ENDPOINT');
  const nbfApiKey = clean(raw, 'NBF_API_KEY');
  if (tsaUrl && !hasProtocol(tsaUrl, ['http:', 'https:'])) errors.push('TSA_URL: invalid: must be an http(s) URL');
  if (external === 'rfc3161' && !tsaUrl) errors.push('TSA_URL: required when LEDGER_EXTERNAL=rfc3161');
  if (external === 'immudb' && !immudbHost) errors.push('IMMUDB_HOST: required when LEDGER_EXTERNAL=immudb');
  if (external === 'nbf' && !nbfEndpoint) errors.push('NBF_ENDPOINT: required when LEDGER_EXTERNAL=nbf');
  if (external === 'nbf' && !nbfApiKey) errors.push('NBF_API_KEY: required when LEDGER_EXTERNAL=nbf');

  const keyFile = clean(raw, 'LEDGER_KEY_FILE');
  if (nodeEnv === 'production') {
    if (!keyFile) errors.push('LEDGER_KEY_FILE: required in production (a dev key is generated only outside production)');
    if (internalServiceKey.startsWith(DEV_ONLY_PREFIX)) {
      errors.push('INTERNAL_SERVICE_KEY: still has the local-development value from .env.example; generate a real secret for production');
    }
  }

  if (errors.length > 0) return { ok: false, errors };
  return {
    ok: true,
    settings: {
      databaseUrl, internalServiceKey, previousServiceKey, port, allowedOrigin, keyFile,
      keyId: clean(raw, 'LEDGER_KEY_ID') ?? 'local-dev-v1',
      external, tsaUrl, immudbHost, nbfEndpoint, nbfApiKey, nodeEnv,
    },
  };
}

function truthy(value: string | undefined): boolean {
  return ['true', '1', 'yes', 'on'].includes((value ?? '').trim().toLowerCase());
}

/** The environment after the `.env` files are loaded (first file wins, real variables win). */
export function readLedgerRawEnv(): Raw {
  if (!truthy(process.env.CRIMENET_SKIP_DOTENV)) {
    dotenv.config({ path: path.resolve(process.cwd(), '.env'), quiet: true });
    dotenv.config({ path: path.resolve(process.cwd(), '../.env'), quiet: true });
  }
  return { ...process.env };
}

/** Signer settings only (read lazily by chain.ts on first signature). */
export function readSignerEnv(): { keyFile?: string; keyId: string } {
  const raw = readLedgerRawEnv();
  return { keyFile: clean(raw, 'LEDGER_KEY_FILE'), keyId: clean(raw, 'LEDGER_KEY_ID') ?? 'local-dev-v1' };
}

/** Loads and validates the settings; on failure prints variable names to stderr and exits 1. */
export function loadLedgerSettings(): LedgerSettings {
  const result = parseLedgerSettings(readLedgerRawEnv());
  if (!result.ok) {
    const lines = ['[ledger] Invalid settings (values are not shown):', ...result.errors.map((e) => `  - ${e}`),
      'Fix the variables above in .env (copy .env.example), then start again.'];
    process.stderr.write(`${lines.join('\n')}\n`);
    process.exit(1);
  }
  return result.settings;
}

