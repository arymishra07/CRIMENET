/** scripts/change-secret.ts on made-up settings files: what it writes, what it keeps, and that it never shows a value. */
import { afterAll, describe, expect, it } from 'bun:test';
import { chmodSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseEnv } from '../src/config/env-schema.js';

const folder = mkdtempSync(path.join(tmpdir(), 'crimenet-change-secret-'));
afterAll(() => {
  for (const name of readdirSync(folder)) chmodSync(path.join(folder, name), 0o600);
  rmSync(folder, { recursive: true });
});

const SCRIPT = path.join(import.meta.dir, '../../scripts/change-secret.ts');
const ZERO = 'invented-value-zero-0123456789abcdef-0';
const ONE = 'invented-value-one-0123456789abcdef-1';
const TWO = 'invented-value-two-0123456789abcdef-2';
const KEY = 'invented-service-key-0123456789abcdef';
const OTHER = [
  '# Made up. Nobody uses this file.', 'DATABASE_URL=postgresql://u:invented-password@localhost:5432/db', 'BETTER_AUTH_URL=http://localhost:3000',
  'GATEWAY_SECRET_TOKEN=invented-gateway-token', 'S3_ENDPOINT=http://localhost:9000', 'S3_BUCKET=b', 'S3_ACCESS_KEY_ID=a', 'S3_SECRET_ACCESS_KEY=invented-storage-key', '',
];
let made = 0;
function file(lines: string[], end = '\n'): string {
  const name = path.join(folder, `made-up-${++made}.env`);
  writeFileSync(name, [...OTHER, ...lines, ''].join(end));
  return name;
}
const withSecret = (list?: string) => [`BETTER_AUTH_SECRET=${ZERO}`, ...(list ? [`BETTER_AUTH_SECRETS=${list}`] : []), `INTERNAL_SERVICE_KEY=${KEY}`];
const values = (name: string) => Object.fromEntries(readFileSync(name, 'utf8').split(/\r?\n/).flatMap((line) => {
  const at = /^[A-Z0-9_]+=/.exec(line)?.[0].length;
  return at ? [[line.slice(0, at - 1), line.slice(at)]] : [];
}));
const backups = (name: string) => readdirSync(folder).filter((other) => other.startsWith(`${path.basename(name)}.before-`)).map((other) => path.join(folder, other));

async function run(args: string[], answer = '') {
  const child = Bun.spawn([process.execPath, SCRIPT, ...args], {
    stdin: new Blob([answer]), stdout: 'pipe', stderr: 'pipe', cwd: folder, env: { ...process.env, CRIMENET_SKIP_DOTENV: 'true' },
  });
  const [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
  const said = out + err;
  // In every case, also when something is wrong.
  for (const value of [ZERO, ONE, TWO, KEY, 'invented-password', 'invented-gateway-token', 'invented-storage-key']) expect(said).not.toContain(value);
  return { code, said };
}
const newest = (name: string) => /^(\d+):([^,]+)/.exec(values(name)['BETTER_AUTH_SECRETS']!)!;

describe('changing the sign-in secret', () => {
  it('only says what it would do unless it is told to do it', async () => {
    const name = file(withSecret());
    const before = readFileSync(name, 'utf8');
    const { code, said } = await run(['sign-in', name]);
    expect(code).toBe(0);
    expect(said).toContain('Everybody has to sign in again');
    expect(said).toContain('Nothing was changed');
    expect(said).toContain('--apply');
    expect(readFileSync(name, 'utf8')).toBe(before);
    expect(backups(name)).toEqual([]);
  });

  it('puts the first new value in a list and keeps the one that is in use', async () => {
    const name = file(withSecret());
    const before = readFileSync(name, 'utf8');
    const { code, said } = await run(['sign-in', name, '--apply'], 'CHANGE\n');
    expect(code).toBe(0);
    const [, number, value] = newest(name);
    expect(number).toBe('1');
    expect(value).toMatch(/^[0-9a-f]{64}$/);
    expect(said).not.toContain(value!);
    expect(values(name)['BETTER_AUTH_SECRET']).toBe(ZERO);
    expect(values(name)['BETTER_AUTH_SECRET_SET_ON']).toBe(new Date().toISOString().slice(0, 10));
    expect(parseEnv(values(name)).success).toBeTrue();
    // Everything else as it was, comments and order included.
    const others = readFileSync(name, 'utf8').split('\n').filter((line) => !/^BETTER_AUTH_SECRETS=|^BETTER_AUTH_SECRET_SET_ON=/.test(line));
    expect(others).toEqual(before.split('\n'));
    expect(backups(name).map((other) => readFileSync(other, 'utf8'))).toEqual([before]);
  });

  it.each([[`1:${ONE}`, '2', `,1:${ONE}`], [`2:${TWO},1:${ONE}`, '3', `,2:${TWO},1:${ONE}`]])('puts the next one in front of a list that is there', async (list, number, kept) => {
    const name = file(withSecret(list));
    expect((await run(['sign-in', name, '--apply'], 'CHANGE\n')).code).toBe(0);
    expect(newest(name)[1]).toBe(number);
    expect(values(name)['BETTER_AUTH_SECRETS']).toEndWith(kept);
    expect(values(name)['BETTER_AUTH_SECRET']).toBe(ZERO);
    expect(parseEnv(values(name)).success).toBeTrue();
  });

  it('keeps the line endings of the file', async () => {
    const name = file(withSecret(`1:${ONE}`), '\r\n');
    await run(['sign-in', name, '--apply'], 'CHANGE\n');
    expect(readFileSync(name, 'utf8').replaceAll('\r\n', '')).not.toContain('\n');
  });

  it('gives the copy of the old file to nobody else', async () => {
    const name = file(withSecret());
    await run(['sign-in', name, '--apply'], 'CHANGE\n');
    const [copy] = backups(name);
    if (process.platform === 'win32') {
      const list = Bun.spawnSync(['icacls', copy!]).stdout.toString();
      expect(list.match(/:\(/g)).toHaveLength(1);
      expect(list.toLowerCase()).toContain(Bun.spawnSync(['whoami']).stdout.toString().trim().toLowerCase());
    } else {
      expect(statSync(copy!).mode & 0o777).toBe(0o600);
    }
  });

  it.each(['', 'yes\n', 'change\n'])('changes nothing without the word it asks for (%j)', async (answer) => {
    const name = file(withSecret());
    const before = readFileSync(name, 'utf8');
    const { code, said } = await run(['sign-in', name, '--apply'], answer);
    expect(code).toBe(1);
    expect(said).toContain('Nothing was changed');
    expect(readFileSync(name, 'utf8')).toBe(before);
    expect(backups(name)).toEqual([]);
  });

  it.each([
    ['no secret', [`INTERNAL_SERVICE_KEY=${KEY}`]],
    ['an empty secret', ['BETTER_AUTH_SECRET=', `INTERNAL_SERVICE_KEY=${KEY}`]],
    ['the same setting twice', [...withSecret(), `BETTER_AUTH_SECRET=${ONE}`]],
    ['a list without numbers', withSecret(ONE)],
    ['a list with a number twice', withSecret(`1:${ONE},1:${TWO}`)],
    ['a list with the oldest in front', withSecret(`1:${ONE},2:${TWO}`)],
    ['a value in a file of its own', [`BETTER_AUTH_SECRET_FILE=/run/secrets/sign-in`, `INTERNAL_SERVICE_KEY=${KEY}`]],
    ['a value over two lines', [`BETTER_AUTH_SECRET="${ZERO}`, `${ONE}"`, `INTERNAL_SERVICE_KEY=${KEY}`]],
  ])('leaves a broken file alone: %s', async (_what, lines) => {
    const name = file(lines);
    const before = readFileSync(name, 'utf8');
    const { code, said } = await run(['sign-in', name, '--apply'], 'CHANGE\n');
    expect(code).toBe(1);
    expect(said).toContain('Nothing was changed');
    expect(said).toMatch(/BETTER_AUTH_SECRET/);
    expect(readFileSync(name, 'utf8')).toBe(before);
    expect(backups(name)).toEqual([]);
  });

  it('leaves a file alone that is not there, is not text or may not be written', async () => {
    const binary = path.join(folder, 'binary.env');
    writeFileSync(binary, Buffer.from([0xff, 0xfe, 0x00, 0x80]));
    const locked = file(withSecret());
    chmodSync(locked, 0o400);
    const before = readFileSync(locked, 'utf8');
    // The administrator of a Linux computer may write everything, so there the last one is not refused.
    const all = process.getuid?.() === 0 ? [path.join(folder, 'missing.env'), binary] : [path.join(folder, 'missing.env'), binary, locked];
    for (const name of all) {
      const { code, said } = await run(['sign-in', name, '--apply'], 'CHANGE\n');
      expect(code).toBe(1);
      expect(said).toContain('Nothing was changed');
      expect(backups(name)).toEqual([]);
    }
    if (all.includes(locked)) expect(readFileSync(locked, 'utf8')).toBe(before);
  });
});

describe('changing the service key', () => {
  it('first adds the new one and keeps the old one beside it, for the services and for matching', async () => {
    const name = file(withSecret());
    const { code, said } = await run(['service', 'add', name, '--apply'], 'CHANGE\n');
    expect(code).toBe(0);
    const now = values(name);
    expect(now['INTERNAL_SERVICE_KEY']).toMatch(/^[0-9a-f]{64}$/);
    expect(now['INTERNAL_SERVICE_KEY_PREVIOUS']).toBe(KEY);
    expect(now['AADHAAR_MATCH_KEY']).toBe(KEY);
    expect(said).not.toContain(now['INTERNAL_SERVICE_KEY']!);
    expect(parseEnv(now).success).toBeTrue();
    // The order that keeps every call accepted: those who check first, the one who sends last.
    const steps = ['ledger-service', 'ner-service', 'face-recognition-service', 'document-analysis-service', 'up -d --no-deps server', 'service remove'].map((step) => said.indexOf(step));
    expect(steps).not.toContain(-1);
    expect(steps).toEqual([...steps].sort((a, b) => a - b));
  });

  it('does not begin a second change while one is open, or the key still in use would be lost', async () => {
    const name = file([...withSecret(), `INTERNAL_SERVICE_KEY_PREVIOUS=${ONE}`]);
    const { code, said } = await run(['service', 'add', name, '--apply'], 'CHANGE\n');
    expect(code).toBe(1);
    expect(said).toContain('service remove');
    expect(values(name)['INTERNAL_SERVICE_KEY']).toBe(KEY);
  });

  it('then removes the old one and leaves the key for matching as it is', async () => {
    const name = file(withSecret());
    await run(['service', 'add', name, '--apply'], 'CHANGE\n');
    const between = values(name);
    expect((await run(['service', 'remove', name, '--apply'], 'CHANGE\n')).code).toBe(0);
    expect(values(name)).toEqual({ ...between, INTERNAL_SERVICE_KEY_PREVIOUS: '' });
    expect((await run(['service', 'remove', name, '--apply'], 'CHANGE\n')).said).toContain('no change is open');
    // The next change keeps the first matching key, not the one just retired.
    await run(['service', 'add', name, '--apply'], 'CHANGE\n');
    expect(values(name)['AADHAAR_MATCH_KEY']).toBe(KEY);
  });
});

it('explains itself when it is called wrongly', async () => {
  for (const args of [[], ['other'], ['service'], ['service', 'swap']]) {
    const { code, said } = await run(args);
    expect(code).toBe(1);
    expect(said).toContain('bun scripts/change-secret.ts sign-in');
  }
});
