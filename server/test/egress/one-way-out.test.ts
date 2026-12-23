/** Every web request of the server goes through `safeFetch`, which knows what may leave. */
import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const SRC = path.join(import.meta.dir, '..', '..', 'src');
const read = (file: string) => readFileSync(path.join(SRC, file), 'utf8');
const files = [...new Bun.Glob('**/*.ts').scanSync(SRC)].map((file) => file.replaceAll('\\', '/'))
  .filter((file) => !file.startsWith('generated/') && !file.endsWith('.test.ts'));
/** Commands with which an administrator makes the accounts of the store and the database. They hold the root key, and the server never runs them. */
const SET_UP = 'direct-access/setup/';
const matching = (pattern: RegExp) => files.filter((file) => pattern.test(read(file))).sort();

describe('outgoing requests', () => {
  it('are made in one place', () => {
    // A vector store has a method of its own called fetch.
    expect(matching(/(?<![\w.])fetch\((?!namespace: string)|globalThis\.fetch/)).toEqual(['direct-access/collector/collector.ts', `${SET_UP}store-admin.ts`, 'utils/fetch.ts']);
    // The recorder is a process of its own without the settings of the server. It asks its own file store for a random name and sends nothing.
    expect(read('direct-access/collector/collector.ts').match(/fetch\([^;]*/g)).toEqual([expect.stringMatching(/^fetch\(`\$\{endpoint\}\/\$\{bucket\}\/\$\{MARK_FOLDER\}\$\{name\}`, \{ method: 'HEAD'/)]);
  });

  it('are not made by the set-up commands from within the server', () => {
    expect(matching(/from '[^']*setup\/[^']*'/).filter((file) => !file.startsWith(SET_UP))).toEqual([]);
    expect(matching(/from '[^']*\/(?:store-admin|database-accounts|apply)\.js'/).filter((file) => !file.startsWith(SET_UP))).toEqual([]);
  });

  it('use no other client except the ones whose address is checked when the server starts', () => {
    // Database, graph, file store and virus scanner: `CASE_DATA_SERVICES` in config/env-schema.ts.
    expect(matching(/from '(?:node:)?(?:net|tls|https?|http2|dgram)'/)).toEqual(['config/boundary.ts', 'direct-access/collector/forward.ts', 'evidence/virus-scan.ts']);
    // The copy of the records goes only to a machine that the operator named as one of the agency's own.
    expect(read('direct-access/collector/settings.ts')).toContain('IN_BOUNDARY_HOSTS');
    expect(matching(/from '@aws-sdk\/client-s3'/)).toEqual([
      `${SET_UP}store-admin.ts`, 'direct-access/store-reader.ts', 'health/probes.ts', 'storage/object-store.ts', 'storage/parts-store.ts', 'storage/read-in-pieces.ts', 'storage/s3-client.ts',
    ]);
    // Every client for the file store is made with the one checked address.
    expect(files.filter((file) => !file.startsWith(SET_UP)).flatMap((file) => read(file).match(/new S3Client\([^)]{0,40}/g) ?? []).filter((made) => !/^new S3Client\((?:storeSettings|\{\s*\.\.\.storeSettings,)/.test(made))).toHaveLength(1);
    expect(read('health/probes.ts')).toContain('endpoint: env.S3_ENDPOINT');
    expect(read('storage/s3-client.ts')).toContain('endpoint: env.S3_ENDPOINT');
    expect(matching(/neo4j\.driver\(/)).toEqual(['graph/neo4j.client.ts']);
    expect(matching(/new PrismaPg\(|new Pool\(/)).toEqual(['lib/db.ts']);
    expect(matching(/from '(?:axios|undici|got|cloudinary|nodemailer|@sentry\/.*)'/)).toEqual([]);
  });

  it('give each library that makes its own requests the checked one', () => {
    expect(matching(/new (?:ChatOpenAI|OpenAI)\(/)).toEqual(['providers/llm.provider.ts']);
    expect(matching(/new Pinecone\(/)).toEqual(['providers/pinecone.client.ts']);
    expect(matching(/new Inngest\(/)).toEqual(['inngest/client.ts']);
    expect(matching(/new Anthropic\(|from '@anthropic-ai\//)).toEqual(['providers/claude.provider.ts']);
    expect(read('providers/claude.provider.ts')).toContain('fetch: safeFetch');
    expect(read('inngest/client.ts')).toContain('fetch: safeFetch');
    expect(read('providers/llm.provider.ts')).toContain('fetch: safeFetch');
    expect(read('providers/pinecone.client.ts')).toContain('fetchApi: fetchFor');
  });

  it('reach the second reader only behind its own gate', () => {
    expect(matching(/claudeReader\(/)).toEqual(['providers/claude.provider.ts', 'second-reader/ask.ts']);
    // What it says is no evidence: nothing that compares, claims or decides may take it in.
    const users = matching(/from '[^']*second-reader\//);
    expect(users.filter((file) => !/^(?:second-reader|openapi|routes)\//.test(file))).toEqual(['providers/claude.provider.ts']);
    expect(matching(/\.secondReading\b/).filter((file) => !file.startsWith('second-reader/'))).toEqual(['ops/erasure/count-places.ts']);
  });
});
