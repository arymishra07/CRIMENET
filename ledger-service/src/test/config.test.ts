// Ledger settings: parsing rules and fail-fast behaviour (no value is ever printed).
import { describe, it, expect } from 'bun:test';
import path from 'node:path';
import { parseLedgerSettings, LEDGER_ENV_KEYS } from '../config.js';

const SECRET = 'ledger-secret-that-must-not-leak-42';
const BASE = {
  LEDGER_DATABASE_URL: 'postgresql://u:p@localhost:5432/crimenet_ledger',
  INTERNAL_SERVICE_KEY: SECRET,
};

describe('parseLedgerSettings', () => {
  it('applies defaults for optional settings', () => {
    const r = parseLedgerSettings(BASE);
    expect(r.ok).toBeTrue();
    if (!r.ok) return;
    expect(r.settings.port).toBe(3002);
    expect(r.settings.allowedOrigin).toBe('http://localhost:4000');
    expect(r.settings.external).toBe('none');
    expect(r.settings.keyId).toBe('local-dev-v1');
    expect(r.settings.keyFile).toBeUndefined();
    expect(r.settings.databaseUrl).toBe(BASE.LEDGER_DATABASE_URL);
  });

  it('falls back to DATABASE_URL and PORT when the LEDGER_ names are unset', () => {
    const r = parseLedgerSettings({ DATABASE_URL: 'postgres://h/db', INTERNAL_SERVICE_KEY: 'k', PORT: '4100' });
    expect(r.ok).toBeTrue();
    if (r.ok) {
      expect(r.settings.databaseUrl).toBe('postgres://h/db');
      expect(r.settings.port).toBe(4100);
    }
  });

  it('LEDGER_DATABASE_URL and LEDGER_PORT win over the shared names', () => {
    const r = parseLedgerSettings({ ...BASE, DATABASE_URL: 'postgres://app/db', PORT: '4000', LEDGER_PORT: '3002' });
    expect(r.ok && r.settings.databaseUrl).toBe(BASE.LEDGER_DATABASE_URL);
    expect(r.ok && r.settings.port).toBe(3002);
  });

  it('reports every missing or invalid variable by name, never by value', () => {
    const r = parseLedgerSettings({ INTERNAL_SERVICE_KEY: '', PORT: `x${SECRET}`, LEDGER_EXTERNAL: SECRET, LEDGER_DATABASE_URL: `mysql://${SECRET}` });
    expect(r.ok).toBeFalse();
    if (r.ok) return;
    const text = r.errors.join('\n');
    for (const name of ['LEDGER_DATABASE_URL', 'INTERNAL_SERVICE_KEY', 'LEDGER_PORT', 'LEDGER_EXTERNAL']) expect(text).toContain(name);
    expect(text).not.toContain(SECRET);
  });

  it('treats REPLACE_ME as unset', () => {
    const r = parseLedgerSettings({ ...BASE, INTERNAL_SERVICE_KEY: 'REPLACE_ME' });
    expect(r.ok).toBeFalse();
  });

  it('requires the anchoring settings of the selected external mode', () => {
    const rfc = parseLedgerSettings({ ...BASE, LEDGER_EXTERNAL: 'rfc3161' });
    expect(!rfc.ok && rfc.errors.join()).toContain('TSA_URL');
    const nbf = parseLedgerSettings({ ...BASE, LEDGER_EXTERNAL: 'nbf', NBF_ENDPOINT: 'https://nbf.example' });
    expect(!nbf.ok && nbf.errors.join()).toContain('NBF_API_KEY');
    const ok = parseLedgerSettings({ ...BASE, LEDGER_EXTERNAL: 'rfc3161', TSA_URL: 'https://freetsa.org/tsr' });
    expect(ok.ok && ok.settings.tsaUrl).toBe('https://freetsa.org/tsr');
  });

  it('production refuses dev-only secrets and a missing key file', () => {
    const r = parseLedgerSettings({ ...BASE, NODE_ENV: 'production', INTERNAL_SERVICE_KEY: 'dev-only-internal-service-key' });
    expect(r.ok).toBeFalse();
    if (!r.ok) {
      expect(r.errors.join()).toContain('INTERNAL_SERVICE_KEY');
      expect(r.errors.join()).toContain('LEDGER_KEY_FILE');
    }
  });

  it('documents every key it reads', () => {
    for (const k of ['LEDGER_DATABASE_URL', 'DATABASE_URL', 'INTERNAL_SERVICE_KEY', 'LEDGER_PORT', 'PORT', 'ALLOWED_ORIGIN',
      'LEDGER_KEY_FILE', 'LEDGER_KEY_ID', 'LEDGER_EXTERNAL', 'TSA_URL', 'IMMUDB_HOST', 'NBF_ENDPOINT', 'NBF_API_KEY', 'NODE_ENV']) {
      expect(LEDGER_ENV_KEYS as readonly string[]).toContain(k);
    }
  });
});

describe('loadLedgerSettings (fail fast)', () => {
  it('exits 1 naming the missing variables without printing values', () => {
    const proc = Bun.spawnSync({
      cmd: [process.execPath, '-e', "const m = await import('./src/config.ts'); m.loadLedgerSettings(); console.log('LOADED')"],
      cwd: path.join(import.meta.dir, '..', '..'),
      env: { PATH: Bun.env.PATH ?? '', SYSTEMROOT: Bun.env.SYSTEMROOT ?? '', CRIMENET_SKIP_DOTENV: 'true', LEDGER_EXTERNAL: SECRET },
    });
    const out = proc.stdout.toString() + proc.stderr.toString();
    expect(proc.exitCode).toBe(1);
    expect(out).toContain('LEDGER_DATABASE_URL');
    expect(out).toContain('INTERNAL_SERVICE_KEY');
    expect(out).not.toContain(SECRET);
    expect(out).not.toContain('LOADED');
  });
});
