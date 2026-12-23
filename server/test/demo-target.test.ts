/** The demo refuses any target that is not a throwaway one, before it contacts anything. */
import { afterAll, describe, expect, it } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import net from 'node:net';
import { join } from 'node:path';
import { makePapers } from '../scripts/demo-review/papers.js';
import { demoSettings } from '../scripts/demo-review/settings.js';
import { refusals, type Settings } from '../scripts/demo-review/target.js';

const DEMO = join(import.meta.dir, '../scripts/demo-review');
const given: Settings = {
  FIXTURE_PASSWORD: 'x'.repeat(40), DEMO_PORT: '4391', DATABASE_URL: 'postgresql://fixture:x@127.0.0.1:5999/fixture', S3_ENDPOINT: 'http://127.0.0.1:5998',
  INNGEST_BASE_URL: 'http://127.0.0.1:5997', DOCUMENT_ANALYSIS_SERVICE_URL: 'http://127.0.0.1:5996',
};
const settings = (change: Settings = {}) => ({ ...demoSettings(given, 'http://127.0.0.1:5995'), ...change });

// Counts who knocks: a refused target must never be asked anything.
let knocks = 0;
const listener = net.createServer((socket) => void (knocks++, socket.destroy()));
await new Promise<void>((resolve) => listener.listen(0, '127.0.0.1', resolve));
const port = (listener.address() as net.AddressInfo).port;
afterAll(() => void listener.close());

function runDemo(change: Settings) {
  const { PATH, SYSTEMROOT, TEMP } = Bun.env;
  return Bun.spawnSync({
    cmd: [process.execPath, '--no-env-file', 'scripts/demo-review/run.ts', '--seed', '1'], cwd: join(import.meta.dir, '..'),
    env: { PATH, SYSTEMROOT, TEMP, ...given, ...change } as Record<string, string>, stdout: 'pipe', stderr: 'pipe',
  });
}

describe('target of the review demo', () => {
  it('is accepted when every part of it is a throwaway one', () => expect(refusals(settings())).toEqual([]));

  for (const [what, change, reason] of [
    ['a database on another computer', { DATABASE_URL: 'postgresql://fixture:x@db.example.test/fixture' }, 'DATABASE_URL is not on this computer'],
    ['a database with another name', { DATABASE_URL: 'postgresql://fixture:x@127.0.0.1:5432/crimenet' }, 'does not name the database'],
    ['a database of another user', { DATABASE_URL: 'postgresql://crimenet:x@127.0.0.1:5432/fixture' }, 'does not name the database'],
    ['a file store elsewhere', { S3_ENDPOINT: 'https://store.example.test' }, 'S3_ENDPOINT is not on this computer'],
    ['another bucket', { S3_BUCKET: 'crimenet-evidence' }, 'the file store is not'],
    ['an address that only looks local', { S3_ENDPOINT: 'http://127.0.0.1.example.test' }, 'S3_ENDPOINT is not on this computer'],
    ['a service that is left to its default', { LEDGER_SERVICE_URL: undefined }, 'LEDGER_SERVICE_URL is not set'],
    ['a scanner elsewhere', { CLAMAV_HOST: 'scanner.example.test' }, 'CLAMAV_HOST is not on this computer'],
    ['a language model', { LLM_API_KEY: 'made-up' }, 'LLM_API_KEY is set'],
    ['a second address for migrations', { DIRECT_URL: 'postgresql://db.example.test/live' }, 'DIRECT_URL is set'],
    ['production', { NODE_ENV: 'production' }, 'NODE_ENV is not development'],
    ['settings from an .env file', { CRIMENET_SKIP_DOTENV: undefined }, '.env file'],
  ] as Array<[string, Settings, string]>) {
    it(`is refused with ${what}`, () => expect(refusals(settings(change)).join('\n')).toContain(reason));
  }

  it('is refused by the command itself, which then contacts nothing', () => {
    const { exitCode, stderr } = runDemo({ DATABASE_URL: `postgresql://someone:x@127.0.0.1:${port}/live`, S3_ENDPOINT: `http://127.0.0.1:${port}`, INNGEST_BASE_URL: `http://127.0.0.1:${port}` });
    expect(exitCode).toBe(1);
    expect(stderr.toString()).toContain('Refused: this is not a throwaway target. Nothing was contacted.');
    expect(knocks).toBe(0);
  });
});

describe('papers of the review demo', () => {
  it('are drawn without knowing what a comparison should give', () => {
    const readers = readdirSync(DEMO).filter((name) => name.endsWith('.ts') && readFileSync(join(DEMO, name), 'utf8').includes("from './expected.json'"));
    expect(readers).toEqual(['check.ts']);
    for (const word of ['SUPPORTED', 'CONTRADICTED', 'INCONCLUSIVE']) expect(readFileSync(join(DEMO, 'papers.ts'), 'utf8')).not.toContain(word);
  });

  it('follow from the seed, and differ with another one', async () => {
    const [once, again, other] = [await makePapers(5), await makePapers(5), await makePapers(6)];
    expect(again.written).toEqual(once.written);
    expect(other.written).not.toEqual(once.written);
  });
});
