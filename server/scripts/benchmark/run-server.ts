/**
 * The `server` part: a real server and a real job runner on throwaway services, refused and started as in the demo.
 *
 *   bun scripts/benchmark/run-server.ts <folder> <label> <server folder>
 */
import { CreateBucketCommand } from '@aws-sdk/client-s3';
import { existsSync, openSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { until } from '../demo-review/api.js';
import { demoSettings } from '../demo-review/settings.js';
import { nameReaderStandIn, SCANNER_NAME, scannerStandIn } from '../demo-review/stand-ins.js';
import { assertEmpty, BUCKET, refusals, storeOf, type Settings } from '../demo-review/target.js';
import { readManifest } from './cases.js';
import type { Facts, Looked } from './rules.js';
import { makeScene } from './scene.js';
import STEPS from './server-cases.js';

const [folder, label, server] = process.argv.slice(2) as [string, string, string];
const nameReader = nameReaderStandIn();
const settings: Settings = { ...demoSettings(process.env, nameReader.url.origin), EVIDENCE_MAX_MB: '1', EGRESS_LOG: join(folder, `outbound-${label}.log`) };
const why = refusals(settings);
if (why.length > 0) {
  console.error(['Refused: this is not a throwaway target. Nothing was contacted.', ...why.map((reason) => `  - ${reason}`)].join('\n'));
  process.exit(1);
}
await assertEmpty(settings);

const env = settings as Record<string, string>;
const bun = (...rest: string[]) => [process.execPath, '--no-env-file', '--no-install', ...rest];
const log = (name: string) => openSync(join(folder, `${label}-${name}.log`), 'w');
async function done(name: string, cmd: string[], cwd = server) {
  const out = log(name);
  if ((await Bun.spawn({ cmd, cwd, env, stdout: out, stderr: out }).exited) !== 0) throw new Error(`${name} failed, see ${join(folder, `${label}-${name}.log`)}`);
}
// An older version is unpacked without packages and uses those of this checkout.
const prisma = join(import.meta.dir, '../../node_modules/prisma/build/index.js');
if (!existsSync(join(server, 'src/generated/prisma'))) await done('prisma-client', bun(prisma, 'generate'));
await done('migrations', bun(prisma, 'migrate', 'deploy'));
await storeOf(settings).send(new CreateBucketCommand({ Bucket: BUCKET }));
// The sample accounts have been the same since the first version that is measured.
await done('accounts', bun('--eval', `const { ensureDevAccounts } = await import('./src/auth/dev-accounts.ts'); const { default: prisma } = await import('./src/lib/db.ts'); await ensureDevAccounts(prisma); process.exit(0);`));

const scanner = await scannerStandIn(settings.CLAMAV_HOST!, join(import.meta.dir, 'scanner.ts'));
const out = log('server');
const running = Bun.spawn({ cmd: bun('--preload', join(import.meta.dir, 'count-outbound.ts'), 'src/app.ts'), cwd: server, env, stdout: out, stderr: out });
const looked: Record<string, Looked> = {};
let failed = true;
try {
  const address = settings.BETTER_AUTH_URL!;
  await until('the server did not start', 90, async () => (await fetch(`${address}/healthz`)).ok);
  await until('the job runner did not find the server', 60, async () => {
    const answer = await fetch(`${settings.INNGEST_BASE_URL}/v0/gql`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"query":"{ apps { connected functionCount } }"}' });
    const { data } = (await answer.json()) as { data: { apps: Array<{ connected: boolean; functionCount: number }> } };
    return data.apps.some(({ connected, functionCount }) => connected && functionCount > 0);
  });
  const scene = await makeScene({ address, database: settings.DATABASE_URL!, folder, setScanner: scanner.set });
  // What a module added later is not asked of an older version.
  const wanted = readManifest().cases.flatMap(({ id, input, newIn }) => ('server' in input && (label === 'current' || !newIn) ? [{ id, step: input.server }] : []));
  for (const { id, step } of wanted) {
    const start = performance.now();
    let facts: Facts | null = null;
    let error: string | undefined;
    try {
      facts = await STEPS[step]!(scene);
    } catch (reason) {
      error = reason instanceof Error ? reason.message : String(reason);
      await scanner.set('says-clean');
    }
    looked[id] = { facts, ms: performance.now() - start, ...(error && { error }) };
    if (looked[id].ms > 30_000) console.log(`  ${label}: ${id} took ${Math.round(looked[id].ms / 1000)} s`);
  }
  await scene.db.end();
  failed = false;
  console.log(`${label}: ${wanted.length} steps on the running server. Virus scanner: ${SCANNER_NAME}`);
} catch (error) {
  console.error(`The server part broke off: ${error instanceof Error ? error.message : error}`);
} finally {
  await scanner.stop();
  running.kill();
  await running.exited;
  writeFileSync(join(folder, `facts-server-${label}.json`), JSON.stringify(looked));
}
process.exit(failed ? 1 : 0);
