/** The agency profile: nothing set means nothing leaves, and each service that gets case data is named. */
import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parseEnv } from '../../src/config/env-schema.js';
import { tracingProblems } from '../../src/config/raw-env.js';
import { env } from '../../src/env.js';
import { outsideTraceSettings } from '../../src/ops/telemetry.js';
import { plainError } from '../../src/utils/logger.js';

const LOCAL = {
  DATABASE_URL: 'postgresql://u:p@localhost:5432/db', BETTER_AUTH_SECRET: 'x'.repeat(32), BETTER_AUTH_URL: 'http://localhost:4000',
  INTERNAL_SERVICE_KEY: 'k'.repeat(32), GATEWAY_SECRET_TOKEN: 't'.repeat(16),
  S3_ENDPOINT: 'http://localhost:9000', S3_BUCKET: 'b', S3_ACCESS_KEY_ID: 'a', S3_SECRET_ACCESS_KEY: 's',
};
const named = (extra: Record<string, string>) => {
  const result = parseEnv({ ...LOCAL, ...extra });
  return result.success ? [] : result.error.issues.map((issue) => String(issue.path[0])).sort();
};

const ELSEWHERE = {
  DATABASE_URL: 'postgresql://u:p@db.agency.example/db', NEO4J_URI: 'bolt://10.0.0.5:7687', S3_ENDPOINT: 'http://objectstore:9000',
  CLAMAV_HOST: 'scanner', INNGEST_BASE_URL: 'http://queue:8288', LEDGER_SERVICE_URL: 'http://ledger:3002', NER_SERVICE_URL: 'http://ner:8000',
  FACE_RECOGNITION_SERVICE_URL: 'http://face:8000', DOCUMENT_ANALYSIS_SERVICE_URL: 'http://documents:8000',
};

describe('agency profile', () => {
  it('is what a server without the setting gets, and an unknown value stops the start', () => {
    const result = parseEnv(LOCAL);
    expect(result.success && result.data.EXTERNAL_PROVIDER_ALLOWED_CLASSIFICATIONS).toBe('NONE');
    expect(named({ EXTERNAL_PROVIDER_ALLOWED_CLASSIFICATIONS: 'ALL' })).toEqual(['EXTERNAL_PROVIDER_ALLOWED_CLASSIFICATIONS']);
  });

  it('does not start until every service that is given case data is named as inside', () => {
    expect(named(ELSEWHERE)).toEqual(Object.keys(ELSEWHERE).sort());
    const all = 'db.agency.example,10.0.0.5,objectstore,scanner,queue,ledger,ner,face,documents';
    expect(named({ ...ELSEWHERE, IN_BOUNDARY_HOSTS: all })).toEqual([]);
    expect(named({ ...ELSEWHERE, IN_BOUNDARY_HOSTS: all.replace(',face', '') })).toEqual(['FACE_RECOGNITION_SERVICE_URL']);
  });

  it('is met by the local stack: docker-compose.yml names each service it points the server at', () => {
    const file = readFileSync(path.join(import.meta.dir, '..', '..', '..', 'docker-compose.yml'), 'utf8').replace(/\$\{[^}]*\}/g, '');
    const section = file.slice(file.indexOf('x-server-env:'), file.indexOf('\nservices:'));
    const stack = Object.fromEntries([...section.matchAll(/^ {2}([A-Z0-9_]+): "?([^"\r\n]*)/gm)].map((match) => [match[1]!, match[2]!]));
    expect(stack.S3_ENDPOINT).toBe('http://objectstore:9000');
    expect(named(stack)).toEqual([]);
    expect(named({ ...stack, IN_BOUNDARY_HOSTS: '' }).length).toBeGreaterThan(5);
  });

  it('takes host names only, so a mistyped entry is reported and not ignored', () => {
    for (const entry of ['http://ner:8000', 'ner:8000', '*', '*.agency.example', 'a b']) expect(named({ IN_BOUNDARY_HOSTS: entry })).toEqual(['IN_BOUNDARY_HOSTS']);
    expect(named({ IN_BOUNDARY_HOSTS: 'postgres, NER ,db.agency.example,10.0.0.5,fd00::1,' })).toEqual([]);
  });

  it('refuses the hidden switches that copy model calls to a vendor', () => {
    expect(tracingProblems({ LANGSMITH_TRACING: 'true', LANGCHAIN_TRACING_V2: 'true', LANGSMITH_TRACING_V2: 'false' }).map((text) => text.split(':')[0]!))
      .toEqual(['LANGSMITH_TRACING', 'LANGCHAIN_TRACING_V2']);
    expect(tracingProblems({})).toEqual([]);
  });

  it('sends traces only to a named host', () => {
    const settings = env as Record<string, unknown>;
    const before = { ...settings };
    try {
      settings.EXTERNAL_PROVIDER_ALLOWED_CLASSIFICATIONS = 'NONE';
      settings.IN_BOUNDARY_HOSTS = 'traces';
      expect(outsideTraceSettings({ OTEL_EXPORTER_OTLP_ENDPOINT: 'http://traces:4318', OTEL_SERVICE_NAME: 'x' })).toEqual([]);
      expect(outsideTraceSettings({})).toEqual([]);
      const outside = { OTEL_EXPORTER_OTLP_ENDPOINT: 'https://traces.vendor.example', OTEL_EXPORTER_OTLP_LOGS_ENDPOINT: 'vendor:4317', OTEL_CONFIG_FILE: 'otel.yaml' };
      expect(outsideTraceSettings(outside)).toEqual(Object.keys(outside));
    } finally {
      Object.assign(settings, before);
    }
  });

  it('keeps out of the log what a library attached to its error', () => {
    const error = Object.assign(new Error('failed'), { status: 500, llmOutput: 'canary-text', error: { echoed: 'canary-text' }, request: 'canary-text' });
    expect(JSON.stringify(plainError(error))).not.toContain('canary-text');
    expect(plainError(error)).toMatchObject({ type: 'Error', message: 'failed', status: 500 });
  });
});
