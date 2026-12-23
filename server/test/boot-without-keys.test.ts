/**
 * The server must start with local infrastructure settings only; every third-party feature
 * then reports "not configured" with the variable to set.
 */
import { describe, it, expect } from 'bun:test';
import path from 'node:path';
import { parseEnv } from '../src/config/env-schema.js';
import { featureReport } from '../src/config/features.js';

const LOCAL_ONLY: Record<string, string> = {
  DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
  BETTER_AUTH_SECRET: 'x'.repeat(32),
  BETTER_AUTH_URL: 'http://localhost:4000',
  INTERNAL_SERVICE_KEY: 'k'.repeat(32),
  GATEWAY_SECRET_TOKEN: 't'.repeat(16),
  S3_ENDPOINT: 'http://localhost:9000',
  S3_BUCKET: 'b',
  S3_ACCESS_KEY_ID: 'a',
  S3_SECRET_ACCESS_KEY: 's',
};

function load(extra: Record<string, string> = {}) {
  const result = parseEnv({ ...LOCAL_ONLY, ...extra });
  if (!result.success) throw new Error(JSON.stringify(result.error.issues));
  return result.data;
}

describe('boot without third-party keys', () => {
  it('parses with local settings only and defaults to the pgvector store', () => {
    expect(load().VECTOR_STORE).toBe('pgvector');
  });

  it('the server settings module loads in a clean process', () => {
    const proc = Bun.spawnSync({
      cmd: [process.execPath, '-e', "await import('./src/env.ts'); console.log('ENV_OK')"],
      cwd: path.join(import.meta.dir, '..'),
      env: { PATH: Bun.env.PATH ?? '', SYSTEMROOT: Bun.env.SYSTEMROOT ?? '', CRIMENET_SKIP_DOTENV: 'true', ...LOCAL_ONLY },
    });
    expect(proc.stdout.toString() + proc.stderr.toString()).toContain('ENV_OK');
    expect(proc.exitCode).toBe(0);
  });

  it('reports every unconfigured feature with the variables that are missing', () => {
    const report = featureReport(load());
    expect(report.llm).toEqual({ configured: false, missing: ['LLM_API_KEY'] });
    expect(report.embeddings).toEqual({ configured: false, missing: ['LLM_API_KEY'] });
    expect(report.googleSignIn).toEqual({ configured: false, missing: ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET'] });
    expect(report.pinecone.configured).toBeFalse();
    expect(report.vectorStore).toEqual({ configured: true, missing: [] });
  });

  it('a local OpenAI-compatible endpoint counts as configured without a key', () => {
    const report = featureReport(load({ LLM_BASE_URL: 'http://localhost:11434/v1' }));
    expect(report.llm.configured).toBeTrue();
  });

  it('embeddings can be switched off for a model provider that has none', () => {
    const report = featureReport(load({ LLM_API_KEY: 'key', EMBEDDING_MODEL: 'none' }));
    expect(report.llm.configured).toBeTrue();
    expect(report.embeddings).toEqual({ configured: false, missing: ['EMBEDDING_MODEL'] });
  });

  it('choosing the pinecone store without its key is reported, not a crash', () => {
    const report = featureReport(load({ VECTOR_STORE: 'pinecone' }));
    expect(report.vectorStore).toEqual({ configured: false, missing: ['PINECONE_API_KEY', 'PINECONE_INDEX_NAME'] });
  });
});
