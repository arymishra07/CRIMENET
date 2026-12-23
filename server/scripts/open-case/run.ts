/**
 * Plays one published case through the running application and keeps every answer. Started by scripts/demo-review.sh:
 *
 *   DEMO_PROGRAM=scripts/open-case/run.ts DEMO_LOG_DIR=<new folder> bash scripts/demo-review.sh <folder of the case> [--all-pictures]
 *
 * The folder holds `given` (hand_over.py). What the case should come to is not read here: that is compare.ts.
 */
import { CreateBucketCommand } from '@aws-sdk/client-s3';
import { openSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { until } from '../demo-review/api.js';
import { demoSettings } from '../demo-review/settings.js';
import { nameReaderStandIn, NAME_READER_NAME, SCANNER_NAME, scannerStandIn } from '../demo-review/stand-ins.js';
import { assertEmpty, BUCKET, refusals, storeOf, type Settings } from '../demo-review/target.js';
import { play } from './play.js';

const caseFolder = process.argv[2];
if (!caseFolder || caseFolder.startsWith('--')) {
  console.error('Name the folder of the case.');
  process.exit(1);
}
const { NER_SERVICE_URL, NEO4J_URI, FIXTURE_PASSWORD, DEMO_FOLDER } = process.env;
const settings: Settings = {
  ...demoSettings(process.env, NER_SERVICE_URL || nameReaderStandIn().url.origin),
  ...(NEO4J_URI && { NEO4J_URI, NEO4J_USER: 'neo4j', NEO4J_PASSWORD: FIXTURE_PASSWORD }),
  EGRESS_LOG: join(DEMO_FOLDER!, 'outbound.log'),
};
const why = refusals(settings);
if (why.length > 0) {
  console.error(['Refused: this is not a throwaway target. Nothing was contacted.', ...why.map((reason) => `  - ${reason}`)].join('\n'));
  process.exit(1);
}
await assertEmpty(settings);

const env = settings as Record<string, string>;
const bun = (...rest: string[]) => [process.execPath, '--no-env-file', ...rest];
const log = (name: string) => openSync(join(DEMO_FOLDER!, `${name}.log`), 'w');
async function done(name: string, cmd: string[]) {
  const out = log(name);
  if ((await Bun.spawn({ cmd, env, stdout: out, stderr: out }).exited) !== 0) throw new Error(`${name} failed, see ${name}.log`);
}
await done('migrations', bun('x', 'prisma', 'migrate', 'deploy'));
await storeOf(settings).send(new CreateBucketCommand({ Bucket: BUCKET }));
await done('accounts', bun('scripts/demo-review/accounts.ts'));

console.log([`Virus scanner: ${SCANNER_NAME}`, `Names: ${NER_SERVICE_URL ? 'the real reader' : NAME_READER_NAME}`,
  `Graph: ${NEO4J_URI ? 'the real one, empty before this run' : 'not started'}`, 'Not started: face service, language model, meaning search, ledger.'].join('\n'));
const scanner = await scannerStandIn(settings.CLAMAV_HOST!);
const out = log('server');
const server = Bun.spawn({ cmd: bun('src/app.ts'), env, stdout: out, stderr: out });
let failed = true;
try {
  const address = settings.BETTER_AUTH_URL!;
  await until('the server did not start', 90, async () => (await fetch(`${address}/healthz`)).ok);
  await until('the job runner did not find the server', 60, async () => {
    const answer = await fetch(`${settings.INNGEST_BASE_URL}/v0/gql`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"query":"{ apps { connected functionCount } }"}' });
    const { data } = (await answer.json()) as { data: { apps: Array<{ connected: boolean; functionCount: number }> } };
    return data.apps.some(({ connected, functionCount }) => connected && functionCount > 0);
  });
  const answers = await play({ address, database: settings.DATABASE_URL!, given: join(caseFolder, 'given'), allPictures: process.argv.includes('--all-pictures'), folder: DEMO_FOLDER! });
  writeFileSync(join(DEMO_FOLDER!, 'answers.json'), JSON.stringify(answers, null, 1));
  failed = false;
  if (process.argv.includes('--hold')) {
    console.log(`Still running at ${address}. Ctrl+C stops and removes everything.`);
    await server.exited;
  }
} catch (error) {
  console.error(`The run broke off: ${error instanceof Error ? error.stack : error}`);
} finally {
  await scanner.stop();
  server.kill();
  await server.exited;
}
process.exit(failed ? 1 : 0);
