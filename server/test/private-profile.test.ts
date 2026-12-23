/** DEPLOYMENT_PROFILE=private: a private installation that is only half set up does not start. */
import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { ENV_DOCS, INFRA_DOCS } from '../src/config/env-docs.js';
import { fillEnv } from '../src/config/env-file.js';
import { formatEnvIssues, parseEnv } from '../src/config/env-schema.js';

const secret = (letter: string) => `${letter}7c1`.repeat(12);
const COMPLETE: Record<string, string> = {
  DEPLOYMENT_PROFILE: 'private', NODE_ENV: 'production', TRUST_PROXY: 'true',
  DATABASE_URL: 'postgresql://crimenet:x@postgres:5432/crimenet', NEO4J_URI: 'bolt://neo4j:7687', S3_ENDPOINT: 'http://objectstore:9000', S3_BUCKET: 'evidence', S3_ACCESS_KEY_ID: 'evidence',
  INNGEST_BASE_URL: 'http://inngest:8288', LEDGER_SERVICE_URL: 'http://ledger-service:3002', NER_SERVICE_URL: 'http://ner-service:8000',
  FACE_RECOGNITION_SERVICE_URL: 'http://face-recognition-service:8000', DOCUMENT_ANALYSIS_SERVICE_URL: 'http://document-analysis-service:8000',
  CLAMAV_HOST: 'scanner.agency.test', IN_BOUNDARY_HOSTS: 'postgres,neo4j,objectstore,inngest,ledger-service,ner-service,face-recognition-service,document-analysis-service,agency.test',
  BETTER_AUTH_URL: 'https://crimenet.agency.test', CLIENT_URL: 'https://crimenet.agency.test', CORS_ORIGINS: 'https://crimenet.agency.test',
  OIDC_ISSUER: 'https://login.agency.test', OIDC_CLIENT_ID: 'crimenet', OIDC_CLIENT_SECRET: 'given-by-the-agency',
  BETTER_AUTH_SECRET: secret('a'), INTERNAL_SERVICE_KEY: secret('b'), GATEWAY_SECRET_TOKEN: secret('c'), S3_SECRET_ACCESS_KEY: secret('d'), NEO4J_PASSWORD: secret('e'),
  WATERMARK_HMAC_SECRET: secret('f'), COI_PEPPER: secret('g'), INNGEST_EVENT_KEY: secret('0'), INNGEST_SIGNING_KEY: secret('1'), EXPORT_SIGNING_PRIVATE_KEY: 'made-up',
};
const problems = (change: Record<string, string> = {}) => {
  const result = parseEnv({ ...COMPLETE, ...change });
  return result.success ? [] : [...new Set(result.error.issues.map(({ path }) => String(path[0])))];
};

/** What Compose makes of `${NAME}`, `${NAME:-other}`, `${NAME:+other}` and `${NAME:?message}`, also one inside the other. */
function filledIn(value: string, file: Record<string, string>): string {
  const next = value.replace(/\$\{([A-Z0-9_]+)(?::([-+?])([^{}]*))?\}/g, (_, name: string, how: string | undefined, other: string) =>
    how === '+' ? (file[name] ? other : '') : file[name] || (how === '-' ? other : ''));
  return next === value ? value : filledIn(next, file);
}

/** What the server gets from docker-compose.private.yml with this .env.private: the file, then the section over it. */
function installed(file: Record<string, string>) {
  const compose = readFileSync(path.join(import.meta.dir, '../../docker-compose.private.yml'), 'utf8').replace(/\r\n/g, '\n');
  const section = compose.slice(compose.indexOf('x-server-env:'), compose.indexOf('\nservices:'));
  const fixed = [...section.matchAll(/^ {2}([A-Z0-9_]+): "?([^"\n]*)/gm)].map(([, key, value]) => [key!, filledIn(value!, file)]);
  return parseEnv({ ...file, ...Object.fromEntries(fixed) });
}

describe('docker-compose.private.yml', () => {
  const example = readFileSync(path.join(import.meta.dir, '../../.env.example'), 'utf8');
  const generated = Object.entries({ ...ENV_DOCS, ...INFRA_DOCS }).filter(([, { group }]) => group === 'generated').map(([key]) => key);
  /** As README-DEPLOY.md says: made by setup-env, then the operator's own values. */
  const file: Record<string, string> = {
    ...Object.fromEntries(fillEnv(example, undefined, generated).text.split('\n').flatMap((line) => (/^[A-Z0-9_]+=/.test(line) ? [[line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]] : []))),
    PUBLIC_HOST: 'crimenet.agency.test', CLAMAV_HOST: 'scanner.agency.test', INNGEST_EVENT_KEY: secret('0'), INNGEST_SIGNING_KEY: secret('1'),
    OIDC_ISSUER: 'https://login.agency.test', OIDC_CLIENT_ID: 'crimenet', OIDC_CLIENT_SECRET: 'given-by-the-agency',
  };

  it('starts with a file made as the instructions say', () => {
    const result = installed(file);
    expect(result.success ? [] : result.error.issues).toEqual([]);
    expect(result.data).toMatchObject({ DEPLOYMENT_PROFILE: 'private', NODE_ENV: 'production', REQUIRE_MFA: true, AUTH_DEV_LOGIN: false, ALLOW_UNSCANNED_FILES: false, INNGEST_DEV: false });
  });

  it('signs in to the database as its owner, or with the account of the application where there are separate ones', () => {
    expect(installed(file).data!.DATABASE_URL).toBe(`postgresql://crimenet:${file.POSTGRES_PASSWORD}@postgres:5432/crimenet`);
    expect(installed({ ...file, APP_DB_PASSWORD: secret('5') }).data!.DATABASE_URL).toBe(`postgresql://crimenet_app:${secret('5')}@postgres:5432/crimenet`);
  });

  it('cannot be weakened from that file, and stops without a scanner or a way to sign in', () => {
    const weaker = { REQUIRE_MFA: 'false', ALLOW_UNSCANNED_FILES: 'true', AUTH_DEV_LOGIN: 'true', EXTERNAL_PROVIDER_ALLOWED_CLASSIFICATIONS: 'RESTRICTED', DEPLOYMENT_PROFILE: 'standard', NODE_ENV: 'development' };
    expect(installed({ ...file, ...weaker }).data).toEqual(installed(file).data);
    expect(installed({ ...file, CLAMAV_HOST: '' }).success).toBeFalse();
    expect(installed({ ...file, OIDC_ISSUER: '' }).success).toBeFalse();
  });

  it('publishes one port, on this machine only, and gives only the web app and the server a way out', () => {
    const services = readFileSync(path.join(import.meta.dir, '../../docker-compose.private.yml'), 'utf8').replace(/\r\n/g, '\n').split('\nservices:\n')[1]!.split('\nsecrets:\n')[0]!;
    const blocks = services.split(/\n(?= {2}[a-z][a-z0-9-]*:\n)/).map((block) => [/^ *([a-z][a-z0-9-]*):/.exec(block)![1]!, block] as const);
    expect(blocks.length).toBe(13);
    expect(blocks.filter(([, block]) => block.includes('ports:')).map(([name]) => name)).toEqual(['client']);
    expect(services).toContain('ports: ["127.0.0.1:');
    expect(blocks.filter(([, block]) => /networks:.*edge/.test(block)).map(([name]) => name)).toEqual(['setup', 'server', 'client']);
  });
});

describe('private deployment profile', () => {
  it('starts when everything is set', () => expect(problems()).toEqual([]));

  for (const [what, change, name] of [
    ['development mode', { NODE_ENV: 'development' }, 'NODE_ENV'],
    ['case data allowed outside', { EXTERNAL_PROVIDER_ALLOWED_CLASSIFICATIONS: 'ROUTINE' }, 'EXTERNAL_PROVIDER_ALLOWED_CLASSIFICATIONS'],
    ['open outgoing calls', { EGRESS_MODE: 'open' }, 'EGRESS_MODE'],
    ['an outside vector store', { VECTOR_STORE: 'pinecone' }, 'VECTOR_STORE'],
    ['an outside reranker', { RERANKER_PROVIDER: 'pinecone' }, 'RERANKER_PROVIDER'],
    ['a model key without an address', { LLM_API_KEY: 'made-up' }, 'LLM_BASE_URL'],
    ['a model at an outside address', { LLM_BASE_URL: 'https://models.example.test/v1' }, 'LLM_BASE_URL'],
    ['an outside embeddings address', { EMBEDDING_BASE_URL: 'https://models.example.test/v1' }, 'EMBEDDING_BASE_URL'],
    ['no virus scanner', { CLAMAV_HOST: '' }, 'CLAMAV_HOST'],
    ['no second factor', { REQUIRE_MFA: 'false' }, 'REQUIRE_MFA'],
    ['unscanned files', { ALLOW_UNSCANNED_FILES: 'true' }, 'ALLOW_UNSCANNED_FILES'],
    ['sample accounts', { AUTH_DEV_LOGIN: 'true' }, 'AUTH_DEV_LOGIN'],
    ['no way to sign in', { OIDC_CLIENT_SECRET: '' }, 'OIDC_ISSUER'],
    ['an address without encryption', { CLIENT_URL: 'http://crimenet.agency.test' }, 'CLIENT_URL'],
    ['an origin without encryption', { CORS_ORIGINS: 'https://crimenet.agency.test,http://other.agency.test' }, 'CORS_ORIGINS'],
    ['no reverse proxy', { TRUST_PROXY: 'false' }, 'TRUST_PROXY'],
    ['no key for signing exports', { EXPORT_SIGNING_PRIVATE_KEY: '' }, 'EXPORT_SIGNING_PRIVATE_KEY'],
    ['no key for watermarks', { WATERMARK_HMAC_SECRET: '' }, 'WATERMARK_HMAC_SECRET'],
    ['a short secret', { GATEWAY_SECRET_TOKEN: 'changeme' }, 'GATEWAY_SECRET_TOKEN'],
    ['the default graph password', { NEO4J_PASSWORD: '' }, 'NEO4J_PASSWORD'],
    ['one secret used twice', { S3_SECRET_ACCESS_KEY: secret('a') }, 'S3_SECRET_ACCESS_KEY'],
  ] as Array<[string, Record<string, string>, string]>) {
    it(`does not start with ${what}`, () => expect(problems(change)).toContain(name));
  }

  it('names what is wrong and never a value', () => {
    const raw = { ...COMPLETE, GATEWAY_SECRET_TOKEN: 'changeme', S3_SECRET_ACCESS_KEY: secret('a') };
    const result = parseEnv(raw);
    const text = result.success ? '' : formatEnvIssues(result.error.issues, raw);
    expect(text).toContain('GATEWAY_SECRET_TOKEN');
    expect(text).not.toContain('changeme');
    expect(text).not.toContain(secret('a'));
  });

  it('can be read: the words of a message are not hidden as if they were secrets', () => {
    const raw = { ...COMPLETE, TRUST_PROXY: 'false', REQUIRE_MFA: 'false', BLIND_HIT_INCLUDE_RESTRICTED: 'true' };
    const result = parseEnv(raw);
    const text = result.success ? '' : formatEnvIssues(result.error.issues, raw);
    expect(text).toContain('TRUST_PROXY: invalid: private profile: must be true');
    expect(text).toContain('REQUIRE_MFA cannot be off in production');
  });

  it('changes nothing for a server that does not ask for it', () => {
    const { DEPLOYMENT_PROFILE: _, ...production } = COMPLETE;
    expect(parseEnv({ ...production, CLAMAV_HOST: '', TRUST_PROXY: 'false' }).success).toBeTrue();
  });
});
