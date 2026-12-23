import { describe, it, expect } from 'bun:test';
import path from 'node:path';
import { formatEnvIssues, parseEnv } from '../src/config/env-schema.js';
import { stripPlaceholders, PLACEHOLDER } from '../src/config/raw-env.js';

const SERVER_DIR = path.join(import.meta.dir, '..');
const SECRET = 'super-secret-value-that-must-not-leak-123';

/** Runs `bun -e "import './src/env.ts'"` in a clean environment (no .env files are read). */
function runEnvImport(extra: Record<string, string>) {
  const proc = Bun.spawnSync({
    cmd: [process.execPath, '-e', "await import('./src/env.ts'); console.log('ENV_OK')"],
    cwd: SERVER_DIR,
    // Only PATH/SYSTEMROOT are inherited so that the developer's real variables never leak in.
    env: {
      PATH: Bun.env.PATH ?? '',
      SYSTEMROOT: Bun.env.SYSTEMROOT ?? '',
      CRIMENET_SKIP_DOTENV: 'true',
      NODE_ENV: 'development',
      ...extra,
    },
  });
  return { code: proc.exitCode, out: proc.stdout.toString() + proc.stderr.toString() };
}

const VALID: Record<string, string> = {
  DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
  BETTER_AUTH_SECRET: SECRET,
  BETTER_AUTH_URL: 'http://localhost:4000',
  GOOGLE_CLIENT_ID: 'id',
  GOOGLE_CLIENT_SECRET: SECRET,
  ALLOWED_GOOGLE_WORKSPACE_DOMAIN: 'example.org',
  PINECONE_API_KEY: SECRET,
  PINECONE_INDEX_NAME: 'idx',
  INTERNAL_SERVICE_KEY: SECRET,
  LLM_API_KEY: SECRET,
  S3_ENDPOINT: 'http://localhost:9000',
  S3_BUCKET: 'b',
  S3_ACCESS_KEY_ID: 'a',
  S3_SECRET_ACCESS_KEY: SECRET,
  GATEWAY_SECRET_TOKEN: SECRET,
};

describe('server settings: fail fast', () => {
  it('starts when every required variable is valid', () => {
    const r = runEnvImport(VALID);
    expect(r.out).toContain('ENV_OK');
    expect(r.code).toBe(0);
  });

  it('exits 1 naming the missing variable, without printing any value', () => {
    const { INTERNAL_SERVICE_KEY: _drop, ...rest } = VALID;
    const r = runEnvImport({ ...rest, DATABASE_URL: `not-a-url-${SECRET}` });
    expect(r.code).toBe(1);
    expect(r.out).toContain('INTERNAL_SERVICE_KEY');
    expect(r.out).toContain('DATABASE_URL');
    expect(r.out).not.toContain(SECRET);
    expect(r.out).not.toContain('ENV_OK');
  });

  it('refuses an internal service key short enough to guess', () => {
    expect(parseEnv({ ...VALID, INTERNAL_SERVICE_KEY: 'k'.repeat(31) }).success).toBeFalse();
    expect(parseEnv({ ...VALID, INTERNAL_SERVICE_KEY: 'k'.repeat(32) }).success).toBeTrue();
  });

  it('treats REPLACE_ME placeholders as missing', () => {
    const r = runEnvImport({ ...VALID, S3_SECRET_ACCESS_KEY: PLACEHOLDER });
    expect(r.code).toBe(1);
    expect(r.out).toContain('S3_SECRET_ACCESS_KEY');
  });

  it('rejects dev-only placeholder secrets in production', () => {
    const result = parseEnv({ ...VALID, NODE_ENV: 'production', INNGEST_EVENT_KEY: 'k', INNGEST_SIGNING_KEY: 'k', BETTER_AUTH_SECRET: 'dev-only-better-auth-secret-change-me' });
    expect(result.success).toBeFalse();
    if (!result.success) expect(result.error.issues.some((i) => i.path[0] === 'BETTER_AUTH_SECRET')).toBeTrue();
  });

  it('refuses the job runner dev mode in production', () => {
    const result = parseEnv({ ...VALID, NODE_ENV: 'production', INNGEST_EVENT_KEY: 'k', INNGEST_SIGNING_KEY: 'k', INNGEST_DEV: 'true' });
    expect(result.success).toBeFalse();
    if (!result.success) expect(result.error.issues.some((i) => i.path[0] === 'INNGEST_DEV')).toBeTrue();
  });

  it('refuses a stand-in for the virus scanner in production', () => {
    const production = { ...VALID, NODE_ENV: 'production', INNGEST_EVENT_KEY: 'k', INNGEST_SIGNING_KEY: 'k', CLAMAV_IS_STAND_IN: 'true' };
    const result = parseEnv(production);
    expect(result.success).toBeFalse();
    if (!result.success) expect(result.error.issues.some((i) => i.path[0] === 'CLAMAV_IS_STAND_IN')).toBeTrue();
  });

  it('formatEnvIssues names variables and never echoes input values', () => {
    const raw = { ...VALID, PORT: `x${SECRET}`, EGRESS_MODE: SECRET };
    const result = parseEnv(raw);
    expect(result.success).toBeFalse();
    if (result.success) return;
    const text = formatEnvIssues(result.error.issues, raw);
    expect(text).toContain('PORT');
    expect(text).toContain('EGRESS_MODE');
    expect(text).not.toContain(SECRET);
  });

  it('stripPlaceholders drops REPLACE_ME values only', () => {
    expect(stripPlaceholders({ A: PLACEHOLDER, B: ' REPLACE_ME ', C: 'x' })).toEqual({ C: 'x' });
  });
});
