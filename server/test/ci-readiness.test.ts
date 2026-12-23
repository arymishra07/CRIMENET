/** The checks around the code: pinned versions, secrets in logs, licences, and what the restore drill refuses. */
import { afterAll, describe, expect, it } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import net from 'node:net';
import { join } from 'node:path';
import { leaksIn, secretsOf } from '../../scripts/check-logs.js';
import { isAllowed, noteFor } from '../../scripts/check-licences.js';
import { differences, fileDifferences, type Fingerprint } from '../scripts/restore-drill/fingerprint.js';

const root = join(import.meta.dir, '../..');
const linesOf = (file: string) => readFileSync(join(root, file), 'utf8').split(/\r?\n/);

describe('versions', () => {
  it('names every action by its commit', () => {
    const used = linesOf('.github/workflows/main.yml').flatMap((line) => /uses: *(\S+)/.exec(line)?.[1] ?? []);
    expect(used.length).toBeGreaterThan(3);
    expect(used.filter((action) => !/@[0-9a-f]{40}$/.test(action))).toEqual([]);
  });

  it('gives no job a secret', () => {
    expect(linesOf('.github/workflows/main.yml').filter((line) => line.includes('secrets.'))).toEqual([]);
  });

  it('names every image that is not our own by its digest', () => {
    const compose = readdirSync(root).filter((name) => /^docker-compose.*\.yml$/.test(name));
    const dockerfiles = readdirSync(root, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map(({ name }) => `${name}/Dockerfile`).filter((file) => {
      try { return linesOf(file).length > 0; } catch { return false; }
    });
    const stages = ['deps', 'tools', 'builder', 'prod-deps'];
    const images = [
      ...compose.flatMap((file) => linesOf(file).flatMap((line) => /^ *image: *(\S+)/.exec(line)?.[1] ?? [])),
      ...dockerfiles.flatMap((file) => linesOf(file).flatMap((line) => /^FROM (\S+)/.exec(line)?.[1] ?? [])),
    ].filter((image) => !image.includes('crimenet/') && !stages.includes(image));
    expect(images.length).toBeGreaterThan(15);
    expect(images.filter((image) => !/@sha256:[0-9a-f]{64}$/.test(image))).toEqual([]);
  });

  // On Bun it passed on 41 of 72 files of 1.7 to 5 MB and never answered the others; on Node all 72 (docs/implementation/M34.md).
  it('runs the web app on Node', () => {
    const runtime = linesOf('client/Dockerfile').filter((line) => line.startsWith('FROM ')).at(-1);
    expect(runtime).toContain('nodejs');
  });
});

describe('secrets in logs', () => {
  const settings = 'POSTGRES_PASSWORD=p4ss/word+of-the-stack\nBETTER_AUTH_SECRETS=2:second-value-of-32-characters-xx,1:first-value\nPORT=4000\nLLM_API_KEY=\nEMBEDDING_MODEL=text-embedding-3-small\n';
  const secrets = secretsOf(settings);

  it('are found as they are, inside an address, and in base64', () => {
    for (const written of ['p4ss/word+of-the-stack', `postgres://u:${encodeURIComponent('p4ss/word+of-the-stack')}@db`, Buffer.from('p4ss/word+of-the-stack').toString('base64')]) {
      expect(leaksIn(`fine\nerror: ${written} refused`, secrets)).toEqual([{ line: 2, name: 'POSTGRES_PASSWORD' }]);
    }
    expect(leaksIn('second-value-of-32-characters-xx', secrets)).toEqual([{ line: 1, name: 'BETTER_AUTH_SECRETS' }]);
  });

  it('are not every setting', () => {
    expect([...secrets.keys()]).toEqual(['POSTGRES_PASSWORD', 'BETTER_AUTH_SECRETS']);
    expect(leaksIn('listening on 4000 with text-embedding-3-small', secrets)).toEqual([]);
  });
});

describe('licences', () => {
  it('of the usual kind pass, one of two is enough, and both count when both apply', () => {
    for (const licence of ['MIT', '(MIT OR GPL-3.0-only)', 'Apache-2.0 AND MIT', 'Apache Software License']) expect(isAllowed(licence)).toBeTrue();
    for (const licence of ['', 'GPL-3.0-only', 'MIT AND LGPL-3.0-or-later', 'SEE LICENSE IN LICENSE']) expect(isAllowed(licence)).toBeFalse();
  });

  it('of another kind need a note', () => {
    expect(noteFor('@arcgis/core', { '@arcgis/*': 'why' })).toBe('why');
    expect(noteFor('arcgis', { '@arcgis/*': 'why' })).toBeUndefined();
  });
});

describe('restore drill', () => {
  const state = (change: Partial<Fingerprint> = {}): Fingerprint => ({ tables: { a: { rows: 2, hash: 'x' } }, rules: { count: 3, hash: 'r' }, sequences: { s: '7' }, ...change });

  it('notices a lost row, a changed row, a lost table, a lost rule and a counter that went back', () => {
    expect(differences(state(), state())).toEqual([]);
    for (const change of [{ tables: { a: { rows: 1, hash: 'x' } } }, { tables: { a: { rows: 2, hash: 'y' } } }, { tables: {} }, { rules: { count: 2, hash: 'q' } }, { sequences: { s: '1' } }] as Array<Partial<Fingerprint>>) {
      expect(differences(state(), state(change)).length).toBe(1);
    }
  });

  it('notices a file that is missing, changed or new', () => {
    const file = { key: 'k', type: 'text/plain', size: 1, sha256: 'h' };
    expect(fileDifferences([file], [file])).toEqual([]);
    expect(fileDifferences([file], [])).toEqual(['file k is missing or changed']);
    expect(fileDifferences([file], [{ ...file, sha256: 'other' }])).toEqual(['file k is missing or changed']);
    expect(fileDifferences([], [file])).toEqual(['file k is new']);
  });

  let knocks = 0;
  const listener = net.createServer((socket) => void (knocks++, socket.destroy())).listen(0, '127.0.0.1');
  afterAll(() => void listener.close());

  it('refuses a real target in every step and contacts nothing', async () => {
    const port = (listener.address() as net.AddressInfo).port;
    const good = {
      FIXTURE_PASSWORD: 'x'.repeat(40), DRILL_FOLDER: 'none', DRILL_LEDGER_PORT: '4392', S3_ENDPOINT: `http://127.0.0.1:${port}`,
      DATABASE_URL: `postgresql://fixture:x@127.0.0.1:${port}/fixture`, LEDGER_DATABASE_URL: `postgresql://fixture:x@127.0.0.1:${port}/fixture`,
    };
    const { PATH, SYSTEMROOT, TEMP } = Bun.env;
    for (const [step, change, reason] of [
      ['make', { DATABASE_URL: `postgresql://crimenet:x@127.0.0.1:${port}/crimenet` }, 'DATABASE_URL does not name'],
      ['load-files', { S3_ENDPOINT: 'https://store.example.test' }, 'S3_ENDPOINT is not on this computer'],
      ['change', { LEDGER_DATABASE_URL: 'postgresql://ledger:x@127.0.0.1:5432/ledger' }, 'LEDGER_DATABASE_URL does not name'],
    ] as Array<[string, Record<string, string>, string]>) {
      const run = Bun.spawnSync({
        cmd: [process.execPath, '--no-env-file', 'scripts/restore-drill/run.ts', step], cwd: join(root, 'server'), stdout: 'pipe', stderr: 'pipe',
        env: { PATH, SYSTEMROOT, TEMP, ...good, ...change } as Record<string, string>,
      });
      expect(run.exitCode).toBe(1);
      expect(run.stderr.toString()).toContain('Nothing was contacted');
      expect(run.stderr.toString()).toContain(reason);
    }
    expect(knocks).toBe(0);
  });
});
