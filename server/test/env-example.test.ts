import { describe, it, expect } from 'bun:test';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { buildEnvExample } from '../src/config/env-example.js';
import { fillEnv } from '../src/config/env-file.js';
import { ENV_DOCS, INFRA_DOCS } from '../src/config/env-docs.js';
import { parseEnv } from '../src/config/env-schema.js';

const example = readFileSync(path.join(import.meta.dir, '..', '..', '.env.example'), 'utf8').replace(/\r\n/g, '\n');
const generated = Object.entries({ ...ENV_DOCS, ...INFRA_DOCS }).filter(([, d]) => d.group === 'generated').map(([k]) => k);
const values = (text: string) =>
  Object.fromEntries(text.split('\n').flatMap((l) => {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(l);
    return m ? [[m[1]!, m[2]!]] : [];
  }));

describe('.env.example and setup-env', () => {
  it('the committed example is exactly what the schema generates', () => {
    expect(example).toBe(buildEnvExample());
  });

  it('a fresh setup gives settings the server accepts, with no third-party key', () => {
    const { text, filled } = fillEnv(example, undefined, generated);
    expect(filled.sort()).toEqual([...generated].sort());
    const result = parseEnv(values(text));
    if (!result.success) throw new Error(JSON.stringify(result.error.issues));
    expect(result.data.LLM_API_KEY).toBeUndefined();
    expect(result.data.DATABASE_URL).toContain(values(text).POSTGRES_PASSWORD!);
  });

  it('never overwrites a value and adds keys that are missing', () => {
    const current = 'BETTER_AUTH_SECRET=keep-me-keep-me-keep-me\nLLM_API_KEY=mine\n';
    const { text, filled } = fillEnv(example, current, generated);
    expect(values(text).BETTER_AUTH_SECRET).toBe('keep-me-keep-me-keep-me');
    expect(values(text).LLM_API_KEY).toBe('mine');
    expect(values(text).INTERNAL_SERVICE_KEY!.length).toBeGreaterThanOrEqual(32);
    expect(filled).not.toContain('BETTER_AUTH_SECRET');
    expect(fillEnv(example, text, generated).filled).toEqual([]);
  });
});
