/**
 * Makes the invented files, has them read by the current document service and by an older one, and puts what was read
 * through the rules. Containers get no network; the rules run beside a counter. Started by scripts/benchmark.sh.
 *
 *   bun scripts/benchmark/run.ts <folder> <parts, with commas> [--no-baseline]
 */
import { openSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { demoSettings } from '../demo-review/settings.js';
import { refusals, type Settings } from '../demo-review/target.js';
import { BASELINES } from './baselines.js';

const [folder, given, ...flags] = process.argv.slice(2) as [string, string, ...string[]];
const parts = given.split(',');
const root = resolve(import.meta.dir, '../../..');
const nobody = 'http://127.0.0.1:9';
const settings: Settings = {
  ...demoSettings({ ...process.env, DEMO_PORT: '9', FIXTURE_PASSWORD: 'no-service-is-started-for-this-part-of-it' }, nobody),
  DATABASE_URL: 'postgresql://fixture:none@127.0.0.1:9/fixture', S3_ENDPOINT: nobody, INNGEST_BASE_URL: nobody, DOCUMENT_ANALYSIS_SERVICE_URL: nobody,
};
const why = refusals(settings);
if (why.length > 0) {
  console.error(['Refused: these settings could reach something real. Nothing was started.', ...why.map((reason) => `  - ${reason}`)].join('\n'));
  process.exit(1);
}

async function run(name: string, cmd: string[], more: Settings = {}) {
  const log = openSync(join(folder, `${name}.log`), 'w');
  const child = Bun.spawn({ cmd, cwd: join(root, 'server'), env: { ...settings, ...more } as Record<string, string>, stdout: 'pipe', stderr: log });
  const said = await new Response(child.stdout).text();
  if ((await child.exited) !== 0) throw new Error(`${name} failed, see ${join(folder, `${name}.log`)}`);
  console.log(said.trimEnd());
}
const image = process.env.DEMO_DOCUMENTS_IMAGE ?? 'crimenet/documents:local';
const inContainer = (service: string, script: string, more: Record<string, string>, ...args: string[]) => [
  'docker', 'run', '--rm', '--network', 'none', '-w', '/app', '-v', `${service}:/app:ro`, '-v', `${import.meta.dir}:/bench:ro`, '-v', `${folder}:/out`,
  ...Object.entries({ PYTHONDONTWRITEBYTECODE: '1', OMP_THREAD_LIMIT: '1', ...more }).flatMap(([name, value]) => ['-e', `${name}=${value}`]), image, 'python', `/bench/${script}`, '/out', ...args,
];
const bun = (script: string, ...args: string[]) => [process.execPath, '--no-env-file', '--no-install', '--preload', join(import.meta.dir, 'count-outbound.ts'), join(import.meta.dir, script), ...args];
const service = (of: string) => join(of, 'document-analysis-service');
const older = (commit: string) => join(process.env.BENCHMARK_VERSIONS ?? '', commit);

const toRead = parts.filter((part) => part === 'files' || part === 'series').join(' ');
const baseline = !flags.includes('--no-baseline');
// The files of the image are also what the server part uploads.
if (toRead || parts.includes('server')) {
  await run('make-inputs', inContainer(service(root), 'make_inputs.py', {}));
  await run('draw', bun('draw.ts', folder), { EGRESS_LOG: join(folder, 'outbound-draw.log') });
}
if (toRead) await run('read-current', inContainer(service(root), 'read_inputs.py', { BENCHMARK_PARTS: toRead }, 'current'));
const rules = (label: string, source: string, answers = label) => run(`rules-${label}`, bun('rules.ts', folder, label, join(source, 'server/src'), answers), { EGRESS_LOG: join(folder, `outbound-rules-${label}.log`) });
if (parts.some((part) => part !== 'server')) {
  await rules('current', root);
  if (baseline) {
    if (parts.includes('files')) {
      // It knows no other kind of question. The papers with amounts are left out: nothing in it could use them.
      await run('read-before', inContainer(service(older(BASELINES.before.commit)), 'read_inputs.py', { BENCHMARK_PARTS: 'files', BENCHMARK_OPS: 'analyze' }, 'before'));
      await rules('before', older(BASELINES.before.commit));
    }
    await rules('firstAmounts', older(BASELINES.firstAmounts.commit), 'current');
  }
}
writeFileSync(join(folder, 'settings.json'), JSON.stringify({ parts, baseline, image }));
