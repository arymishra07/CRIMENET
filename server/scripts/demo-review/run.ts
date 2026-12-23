/**
 * The demo itself, started by scripts/demo-review.sh. Runs the real server and the real job runner on
 * throwaway services, plays the story through the HTTP API, and compares the answers with expected.json.
 *
 *   bun scripts/demo-review/run.ts --seed <number> [--hold]
 */
import { CreateBucketCommand } from '@aws-sdk/client-s3';
import { openSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { until } from './api.js';
import { check } from './check.js';
import { makePapers, type Paper } from './papers.js';
import { demoSettings } from './settings.js';
import { NAME_READER_NAME, nameReaderStandIn, SCANNER_NAME, scannerStandIn } from './stand-ins.js';
import { play } from './story.js';
import { assertEmpty, BUCKET, refusals, storeOf } from './target.js';

const args = process.argv.slice(2);
const seed = Number(args[args.indexOf('--seed') + 1]);
if (!args.includes('--seed') || !Number.isSafeInteger(seed) || seed < 0) {
  console.error('Give a seed: --seed <whole number from 0>.');
  process.exit(1);
}

const nameReader = nameReaderStandIn();
const settings = demoSettings(process.env, nameReader.url.origin);
const why = refusals(settings);
if (why.length > 0) {
  console.error(['Refused: this is not a throwaway target. Nothing was contacted.', ...why.map((reason) => `  - ${reason}`)].join('\n'));
  process.exit(1);
}
await assertEmpty(settings);
console.log('Target: new, empty throwaway services on this computer.');

const folder = settings.DEMO_FOLDER!;
const env = settings as Record<string, string>;
/** Bun itself would read an .env file of this folder. */
const bun = (...rest: string[]) => [process.execPath, '--no-env-file', ...rest];
const log = (name: string) => openSync(join(folder, `${name}.log`), 'w');

async function done(name: string, cmd: string[]) {
  const out = log(name);
  if ((await Bun.spawn({ cmd, env, stdout: out, stderr: out }).exited) !== 0) throw new Error(`${name} failed, see ${join(folder, `${name}.log`)}`);
}

await done('migrations', bun('x', 'prisma', 'migrate', 'deploy'));
await storeOf(settings).send(new CreateBucketCommand({ Bucket: BUCKET }));
await done('accounts', bun('scripts/demo-review/accounts.ts'));

/** Every reply of a supplier gets a real signature from an issuer that exists for this run only. */
async function signReplies(papers: Paper[]) {
  const replies = papers.filter(({ name }) => name.startsWith('supplier-reply'));
  const signer = Bun.spawn({
    cmd: ['docker', 'exec', '-i', env.DEMO_DOCUMENTS_CONTAINER!, 'python', '-c', await Bun.file(join(import.meta.dir, 'sign-replies.py')).text()],
    env, stdin: new Blob([JSON.stringify({ papers: Object.fromEntries(replies.map(({ name, bytes }) => [name, bytes.toString('base64')])) })]), stdout: 'pipe', stderr: log('signing'),
  });
  const answer = await new Response(signer.stdout).text();
  if ((await signer.exited) !== 0) throw new Error(`signing failed, see ${join(folder, 'signing.log')}`);
  const { papers: signed, issuer } = JSON.parse(answer) as { papers: Record<string, string>; issuer: string };
  for (const paper of replies) paper.bytes = Buffer.from(signed[paper.name]!, 'base64');
  // As an administrator would do with a real issuer. The folder belongs to this run.
  writeFileSync(join(settings.DEMO_TRUST_FOLDER!, 'test-issuer.pem'), issuer);
}

const made = await makePapers(seed);
/** Two more, for the step where the scanner fails. */
const late = (await makePapers(seed + 1)).papers.slice(-2).map((paper) => ({ ...paper, name: paper.name.replace('from-seed', 'added-later') }));
await signReplies(made.papers);
writeFileSync(join(folder, 'written.json'), JSON.stringify(made.written));
for (const { name, bytes } of made.papers) writeFileSync(join(folder, `${name}.pdf`), bytes);
console.log(`Papers: ${made.papers.length} PDF files, two of them drawn from seed ${seed}. Replies are signed by a test issuer made for this run.`);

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
  console.log(['The server and the job runner are the real ones. Not real, or not started:',
    `  - virus scanner: ${SCANNER_NAME}`, `  - ${NAME_READER_NAME}`, '  - signing certificates: a test issuer, trusted by this run only',
    '  - who sent a reply: typed in by the demo, nobody was called', '  - second factor at sign-in: off, sample accounts',
    '  - ledger, graph, face service, language model, meaning search: not started'].join('\n'));

  const results = await play({
    address, papers: made.papers, late: [late[0]!, late[1]!], setScanner: scanner.set,
    keepExport: (zip) => writeFileSync(join(folder, 'export.zip'), zip),
  });
  writeFileSync(join(folder, 'results.json'), JSON.stringify(results, null, 2));

  console.log('\n== Compared with expected.json');
  const lines = check(results, made.written);
  for (const { state, what, got, wanted } of lines) console.log(state === 'ok' ? `   ok    ${what}` : `   ${state === 'open' ? 'OPEN ' : 'WRONG'} ${what}: got ${JSON.stringify(got)}, written on the papers or expected: ${JSON.stringify(wanted)}`);
  const count = (wanted: string) => lines.filter(({ state }) => state === wanted).length;
  failed = count('wrong') > 0;
  console.log(`\n${count('ok')} of ${lines.length} checks agree, ${count('open')} left open by the rule, ${count('wrong')} wrong.${failed ? ' SOME ANSWERS ARE NOT AS EXPECTED.' : ''}`);
  if (args.includes('--hold')) {
    await scanner.set('says-clean');
    console.log(`Still running at ${address}. Press Ctrl+C to stop and remove everything.\nTo look at it, in the folder client:
  BACKEND_URL=${address} NEXT_PUBLIC_APP_URL=${settings.CLIENT_URL} BETTER_AUTH_COOKIE_PREFIX=${settings.BETTER_AUTH_COOKIE_PREFIX} bun x next dev -p ${new URL(settings.CLIENT_URL!).port}`);
    await server.exited;
  }
} catch (error) {
  console.error(`\nThe demo broke off: ${error instanceof Error ? error.message : error}`);
} finally {
  await scanner.stop();
  server.kill();
  await server.exited;
}
process.exit(failed ? 1 : 0);
