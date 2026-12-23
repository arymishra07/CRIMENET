/** The list of benchmark cases holds together, and the scorer calls a wrong answer wrong. */
import { describe, expect, it } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readManifest, readMatrix, type Case } from '../scripts/benchmark/cases.js';
import { interval, percentile, score } from '../scripts/benchmark/score.js';
import STEPS from '../scripts/benchmark/server-cases.js';

const { cases, families, notYetCovered } = readManifest();
const root = join(import.meta.dir, '../..');

describe('the list of cases', () => {
  it('has at least 100 cases, each once, all invented and each of a named source', () => {
    expect(cases.length).toBeGreaterThanOrEqual(100);
    expect(new Set(cases.map(({ id }) => id)).size).toBe(cases.length);
    expect(new Set(cases.map(({ input, expect: wanted }) => JSON.stringify([input, Object.keys(wanted)]))).size).toBe(cases.length);
    expect(cases.filter(({ synthetic, family, expect: wanted }) => synthetic !== true || !families[family] || Object.keys(wanted).length === 0)).toEqual([]);
  });

  it('says for every source whether it was held out, and has cases on both sides', () => {
    for (const heldOut of [true, false]) expect(cases.filter(({ family }) => families[family]!.heldOut === heldOut).length).toBeGreaterThan(20);
    expect(Object.values(families).filter(({ heldOut }) => typeof heldOut !== 'boolean')).toEqual([]);
  });

  it('asks the running server only for steps that exist, and uses each of them', () => {
    expect(cases.flatMap(({ input }) => ('server' in input ? [input.server] : [])).sort()).toEqual(Object.keys(STEPS).sort());
  });

  it('names what is not covered yet', () => expect(JSON.stringify(notYetCovered)).toMatch(/M15[^]*M16/));
});

describe('the map of the research test matrix', () => {
  const checks = readMatrix();
  it('has each of the 125 checks once, and says what is missing where it is not covered', () => {
    expect(new Set(checks.map(({ id }) => id)).size).toBe(125);
    expect(checks.filter(({ coverage, note }) => coverage !== 'covered' && !note)).toEqual([]);
    expect(checks.filter(({ coverage, cases: named, tests }) => (coverage === 'none') !== (named.length + tests.length === 0))).toEqual([]);
  });

  it('names cases and tests that exist', () => {
    const ids = new Set(cases.map(({ id }) => id));
    const gone = checks.flatMap((check) => [
      ...check.cases.filter((id) => !ids.has(id)),
      ...check.tests.filter((test) => {
        const [file, name] = test.split(' :: ') as [string, string];
        return !existsSync(join(root, file)) || !readFileSync(join(root, file), 'utf8').includes(name);
      }),
    ]);
    expect(gone).toEqual([]);
  });
});

describe('the scorer', () => {
  const one = (wanted: Case['expect'], facts: Record<string, unknown> | null, open?: Case['open']) =>
    score({ id: 'x', family: 'x', area: 'x', module: 'x', expect: wanted, open }, { facts, ms: 1 }).verdict;
  it('tells exact, open, wrong, refused and not offered apart', () => {
    expect(one({ total: '500' }, { total: '500' })).toBe('exact');
    expect(one({ total: '500' }, { total: null })).toBe('open');
    expect(one({ total: '500' }, { total: '5000' })).toBe('wrong');
    expect(one({ total: null }, { total: '500' })).toBe('wrong');
    expect(one({ outcome: 'SUPPORTED' }, { outcome: 'INCONCLUSIVE' }, { outcome: ['INCONCLUSIVE'] })).toBe('open');
    expect(one({ total: '500' }, { status: 422 })).toBe('rejected');
    expect(one({ total: '500' }, null)).toBe('not-offered');
    expect(one({ text: { has: '85,000' } }, { text: '35,000' })).toBe('wrong');
  });
  it('counts a case that broke off as an error', () => expect(score({ id: 'x', family: 'x', area: 'x', module: 'x', expect: { a: 1 } }, { facts: { a: 1 }, ms: 1, error: 'stopped' }).verdict).toBe('error'));

  it('gives percentiles that were measured, and the known interval for 8 of 10', () => {
    expect(percentile([5, 1, 4, 2, 3], 0.5)).toBe(3);
    expect(percentile([5, 1, 4, 2, 3], 0.95)).toBe(5);
    expect(percentile([], 0.5)).toBeNull();
    expect(interval(8, 10)!.map((edge) => edge.toFixed(2))).toEqual(['0.49', '0.94']);
  });
});

it('the benchmark refuses a target that is not a throwaway one, before it contacts anything', () => {
  const { PATH, SYSTEMROOT, TEMP } = Bun.env;
  const { exitCode, stderr } = Bun.spawnSync({
    cmd: [process.execPath, '--no-env-file', 'scripts/benchmark/run-server.ts', '/nowhere', 'current', '.'], cwd: join(root, 'server'), stdout: 'pipe', stderr: 'pipe',
    env: {
      PATH, SYSTEMROOT, TEMP, FIXTURE_PASSWORD: 'x'.repeat(40), DEMO_PORT: '4391', DATABASE_URL: 'postgresql://someone:x@127.0.0.1:1/live', S3_ENDPOINT: 'http://127.0.0.1:1',
      INNGEST_BASE_URL: 'http://127.0.0.1:1', DOCUMENT_ANALYSIS_SERVICE_URL: 'http://127.0.0.1:1',
    } as Record<string, string>,
  });
  expect(exitCode).toBe(1);
  expect(stderr.toString()).toContain('Refused: this is not a throwaway target. Nothing was contacted.');
});
