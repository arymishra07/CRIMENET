/** scripts/dev-up.sh on a computer whose Docker has little memory. Docker is a stand-in that writes down what it was asked. */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const STAND_IN = `#!/usr/bin/env bash
case "$1 $2" in
  "info --format") echo "$DOCKER_BYTES" ;;
  "version --format") echo 28.0.0 ;;
  # As if it ran already: the script then does not try the two ports, which takes seconds on Windows.
  "compose ps") echo running ;;
  "compose build") echo "$3 \${BUILD_WITHOUT_TYPE_CHECK:-false}" >> asked.txt; [ "$3" != "$BREAKS" ] ;;
esac
`;
// The script starts some twenty programs, which is slow on Windows while other tests run.
const SHELL_MS = 30_000;
let folder: string;

beforeEach(() => {
  folder = mkdtempSync(path.join(tmpdir(), 'dev-up-'));
  for (const name of ['scripts', 'bin']) mkdirSync(path.join(folder, name));
  copyFileSync(path.join(import.meta.dir, '../../scripts/dev-up.sh'), path.join(folder, 'scripts/dev-up.sh'));
  writeFileSync(path.join(folder, 'scripts/setup-env.ts'), "await Bun.write('.env', 'CLIENT_PORT=38117\\nAPI_PORT=38118\\n');");
  // The script waits between two tries; the test does not.
  for (const [name, text] of [['docker', STAND_IN], ['sleep', '#!/usr/bin/env bash\n']] as const) {
    writeFileSync(path.join(folder, 'bin', name), text);
    chmodSync(path.join(folder, 'bin', name), 0o755);
  }
});
afterEach(() => rmSync(folder, { recursive: true, force: true }));

function start(megabytes: number, breaks = 'nothing') {
  const { BUILD_WITHOUT_TYPE_CHECK: _, ...env } = process.env;
  const run = Bun.spawnSync(['bash', '-c', 'PATH="$PWD/bin:$PATH" exec bash scripts/dev-up.sh'], {
    cwd: folder, env: { ...env, DOCKER_BYTES: String(megabytes * 1_048_576), BREAKS: breaks },
  });
  const asked = path.join(folder, 'asked.txt');
  return { code: run.exitCode, said: `${run.stdout}${run.stderr}`, built: existsSync(asked) ? readFileSync(asked, 'utf8').trim().split('\n') : [] };
}

describe('starting with little memory', () => {
  it('stops before the first build where the services cannot run, and says how to give Docker more', () => {
    const { code, said, built } = start(1962);
    expect([code, built]).toEqual([1, []]);
    for (const word of ['1962 MB', 'Settings', '.wslconfig', 'memory=', 'wsl --shutdown']) expect(said).toContain(word);
  }, SHELL_MS);

  it('leaves the type check out of the web app where it does not fit, and says so', () => {
    const { code, said, built } = start(3900);
    expect(code).toBe(0);
    expect(built).toContain('client true');
    expect(said).toContain('without its type check');
  }, SHELL_MS);

  it('makes the type check where there is room', () => {
    const { code, said, built } = start(8000);
    expect(code).toBe(0);
    expect(built).toContain('client false');
    expect(said).not.toContain('type check');
  }, SHELL_MS);

  it('names the memory as a reason when a build breaks three times', () => {
    const { code, said, built } = start(3900, 'client');
    expect([code, built.filter((line) => line.startsWith('client')).length]).toEqual([1, 3]);
    expect(said).toContain('cannot allocate memory');
  }, SHELL_MS);
});
