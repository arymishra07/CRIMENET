import { describe, it, expect } from 'bun:test';
import fs from 'fs';
import path from 'path';
import { parseEnv, normaliseRawEnv } from '../src/env.js';

// Values that make every REQUIRED key valid (placeholders, not secrets).
const REQUIRED: Record<string, string> = {
  DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
  BETTER_AUTH_SECRET: 'x'.repeat(32),
  BETTER_AUTH_URL: 'http://localhost:4000',
  GOOGLE_CLIENT_ID: 'id',
  GOOGLE_CLIENT_SECRET: 'secret',
  ALLOWED_GOOGLE_WORKSPACE_DOMAIN: 'example.org',
  PINECONE_API_KEY: 'key',
  PINECONE_INDEX_NAME: 'idx',
  INTERNAL_SERVICE_KEY: 'k'.repeat(32),
  LLM_API_KEY: 'k',
  S3_ENDPOINT: 'http://localhost:9000',
  S3_BUCKET: 'b',
  S3_ACCESS_KEY_ID: 'a',
  S3_SECRET_ACCESS_KEY: 's',
  GATEWAY_SECRET_TOKEN: 't',
};

const OPTIONAL_BLANK_IN_EXAMPLE = [
  'BOOTSTRAP_ADMIN_EMAIL', 'OIDC_ISSUER', 'OIDC_CLIENT_ID', 'OIDC_CLIENT_SECRET', 'OIDC_SCOPES',
  'ALLOWED_EMAIL_DOMAINS', 'EMBEDDING_BASE_URL', 'LLM_BASE_URL', 'EGRESS_ALLOWLIST', 'RERANKER_BASE_URL',
  'CLAMAV_HOST', 'PINECONE_HYBRID_INDEX_NAME', 'EXPORT_SIGNING_PRIVATE_KEY', 'ACCESS_ALLOWED_CIDRS',
  'WATERMARK_HMAC_SECRET', 'COI_PEPPER', 'JML_WEBHOOK_SECRET', 'S3_PUBLIC_URL',
];

describe('env: empty optional values', () => {
  it('optional variables set to "" parse as unset', () => {
    const raw: Record<string, string> = { ...REQUIRED };
    for (const k of OPTIONAL_BLANK_IN_EXAMPLE) raw[k] = '';
    const result = parseEnv(raw);
    if (!result.success) throw new Error(JSON.stringify(result.error.issues));
    expect(result.data.OIDC_ISSUER).toBeUndefined();
    expect(result.data.BOOTSTRAP_ADMIN_EMAIL).toBeUndefined();
    expect(result.data.WATERMARK_HMAC_SECRET).toBeUndefined();
    expect(result.data.COI_PEPPER).toBeUndefined();
    expect(result.data.JML_WEBHOOK_SECRET).toBeUndefined();
  });

  it('empty values fall back to schema defaults', () => {
    const result = parseEnv({ ...REQUIRED, PORT: '', NEO4J_URI: '  ', BETTER_AUTH_COOKIE_PREFIX: '' });
    if (!result.success) throw new Error(JSON.stringify(result.error.issues));
    expect(result.data.PORT).toBe(4000);
    expect(result.data.NEO4J_URI).toBe('bolt://localhost:7687');
    expect(result.data.BETTER_AUTH_COOKIE_PREFIX).toBe('crimenet');
  });

  it('a required variable set to "" still fails', () => {
    const result = parseEnv({ ...REQUIRED, DATABASE_URL: '' });
    expect(result.success).toBeFalse();
    if (!result.success) expect(result.error.issues.some((i) => i.path[0] === 'DATABASE_URL')).toBeTrue();
  });

  it('non-empty invalid optional values are still rejected', () => {
    expect(parseEnv({ ...REQUIRED, OIDC_ISSUER: 'not a url' }).success).toBeFalse();
    expect(parseEnv({ ...REQUIRED, COI_PEPPER: 'short' }).success).toBeFalse();
  });

  it('the shipped .env.example with required keys filled in parses', () => {
    const text = fs.readFileSync(path.join(import.meta.dir, '..', '..', '.env.example'), 'utf8');
    const raw: Record<string, string> = {};
    for (const line of text.split(/\r?\n/)) {
      const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
      if (m) raw[m[1]!] = m[2]!.replace(/\s+#.*$/, '').trim();
    }
    for (const [k, v] of Object.entries(REQUIRED)) if (!raw[k]) raw[k] = v;
    const result = parseEnv(raw);
    if (!result.success) throw new Error(JSON.stringify(result.error.issues));
    expect(result.success).toBeTrue();
  });

  it('normaliseRawEnv drops only blank values', () => {
    expect(normaliseRawEnv({ A: '', B: ' ', C: 'x', D: undefined })).toEqual({ C: 'x' });
  });
});
