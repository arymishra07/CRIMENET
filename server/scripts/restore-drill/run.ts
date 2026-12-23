/**
 * The steps of scripts/restore-drill.sh that need the server's own code. Every step first refuses anything that
 * is not a throwaway target on this computer, with the same rules as the review demo.
 *
 *   bun scripts/restore-drill/run.ts make | save-files | change | empty | load-files | compare
 */
import { CreateBucketCommand, DeleteObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { createHash, randomBytes } from 'node:crypto';
import { appendFileSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { demoSettings } from '../demo-review/settings.js';
import { scannerStandIn } from '../demo-review/stand-ins.js';
import { assertEmpty, BUCKET, refusals, storeOf, type Settings } from '../demo-review/target.js';
import { differences, fileDifferences, filesOf, fingerprint, listFiles, type Fingerprint, type StoredFile } from './fingerprint.js';

const nobody = 'http://127.0.0.1:9';
const { DRILL_FOLDER: folder, DRILL_LEDGER_PORT: ledgerPort, LEDGER_DATABASE_URL: ledgerDatabase } = process.env;
const settings: Settings = {
  ...demoSettings({ ...process.env, DEMO_PORT: '9', INNGEST_BASE_URL: nobody, DOCUMENT_ANALYSIS_SERVICE_URL: nobody }, nobody),
  LEDGER_SERVICE_URL: `http://127.0.0.1:${ledgerPort}`,
};
const why = [...refusals(settings), ...refusals({ ...settings, DATABASE_URL: ledgerDatabase }).map((reason) => reason.replace('DATABASE_URL', 'LEDGER_DATABASE_URL'))];
if (!folder) why.push('DRILL_FOLDER is not set');
if (why.length > 0) {
  console.error(['Refused: this is not a throwaway target. Nothing was contacted.', ...new Set(why.map((reason) => `  - ${reason}`))].join('\n'));
  process.exit(1);
}
Object.assign(process.env, settings);

const say = (text: string) => void process.stdout.write(`   ${text}\n`);
// The database client prints every statement outside production.
console.log = (...parts: unknown[]) => appendFileSync(join(folder!, 'statements.log'), `${parts.join(' ')}\n`);
const store = storeOf(settings);
const inBackup = (name: string) => join(folder!, 'backup', name);
const read = <T>(name: string): T => JSON.parse(readFileSync(join(folder!, name), 'utf8'));
const write = (name: string, value: unknown) => writeFileSync(join(folder!, name), JSON.stringify(value, null, 2));
const keyFile = join(folder!, 'ledger-signing.key');

interface State { main: Fingerprint; ledger: Fingerprint; files: StoredFile[] }
const state = async (): Promise<State> => ({ main: await fingerprint(settings.DATABASE_URL!), ledger: await fingerprint(ledgerDatabase!), files: await listFiles(store, BUCKET) });
const rowsOf = ({ tables }: Fingerprint) => Object.values(tables).reduce((sum, { rows }) => sum + rows, 0);
const describe = ({ main, ledger, files }: State) =>
  `${rowsOf(main)} rows in ${Object.keys(main.tables).length} tables, ${main.rules.count} database rules, ${rowsOf(ledger)} ledger rows, ${files.length} files of ${Math.round(files.reduce((sum, { size }) => sum + size, 0) / 1024)} KB`;

/** The real ledger service with its production rules, which refuse to start without the signing key. */
async function withLedger<T>(key: string, work: (ask: (path: string, body?: unknown) => Promise<any>) => Promise<T>): Promise<T> {
  const out = openSync(join(folder!, 'ledger.log'), 'a');
  const { PATH, SYSTEMROOT, TEMP } = process.env;
  const child = Bun.spawn({
    cmd: [process.execPath, '--no-env-file', 'index.ts'], cwd: join(import.meta.dir, '../../../ledger-service'), stdout: out, stderr: out,
    env: { PATH, SYSTEMROOT, TEMP, CRIMENET_SKIP_DOTENV: 'true', NODE_ENV: 'production', LEDGER_DATABASE_URL: ledgerDatabase, LEDGER_KEY_FILE: key, LEDGER_KEY_ID: 'drill', LEDGER_PORT: ledgerPort, INTERNAL_SERVICE_KEY: settings.INTERNAL_SERVICE_KEY } as Record<string, string>,
  });
  try {
    for (let left = 60; ; left--) {
      if (child.exitCode !== null || left === 0) throw new Error(`the ledger did not start, see ${join(folder!, 'ledger.log')}`);
      if (await fetch(`${settings.LEDGER_SERVICE_URL}/health`).then(({ ok }) => ok, () => false)) break;
      await Bun.sleep(250);
    }
    return await work(async (path, body) => {
      const answer = await fetch(`${settings.LEDGER_SERVICE_URL}${path}`, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', 'X-Internal-Service-Key': settings.INTERNAL_SERVICE_KEY! }, body: body ? JSON.stringify(body) : undefined });
      if (!answer.ok) throw new Error(`the ledger answered ${answer.status} to ${path}`);
      return answer.json();
    });
  } finally {
    child.kill();
    await child.exited;
  }
}

/** Through the server's own intake, so that rows, versions, waiting jobs and stored files are as in real use. */
async function addCase(number: number, files: number): Promise<{ caseId: string; stored: Array<{ id: string; sha256Hash: string; storageKey: string }> }> {
  const { default: prisma } = await import('../../src/lib/db.js');
  const { ingest } = await import('../../src/evidence/evidence-intake.service.js');
  const { keepOriginal } = await import('../../src/evidence/copies/keep-original.js');
  const { readWorkingCopy } = await import('../../src/evidence/copies/working-copy.js');
  const { audit } = await import('../../src/audit/audit.service.js');
  const user = await prisma.user.findFirstOrThrow({ where: { role: 'INSPECTOR' } });
  const day = new Date('2026-03-01T04:30:00Z');
  const { id: caseId } = await prisma.case.create({
    data: { firNumber: `DRILL-${number}`, firYear: 2026, policeStationId: user.policeStationId!, offenseType: 'Cheating', narrative: `Invented case ${number}. मनगढ़ंत मामला।`, occurredAt: day, registeredAt: day },
  });
  await audit.record({ action: 'CASE_CREATE', actorType: 'USER', outcome: 'SUCCESS', userId: user.id, caseId, resourceType: 'Case', resourceId: caseId });
  const stored = [];
  for (let i = 1; i <= files; i++) {
    // One of them is large enough to be sent to the store in parts.
    const text = `Invented file ${i} of case ${number}.\n${randomBytes(i === 1 ? 4_000_000 : 2_000 * i).toString('hex')}\n`;
    const file = await ingest({ user, caseId, stream: Readable.from([Buffer.from(text)]), fileName: `कागज़ ${number}-${i}.txt`, declaredMime: 'text/plain', origin: 'UPLOAD' });
    await audit.record({ action: 'EVIDENCE_UPLOAD', actorType: 'USER', outcome: 'SUCCESS', userId: user.id, caseId, resourceType: 'EvidenceFile', resourceId: file.id });
    stored.push(file);
    // The last one of each case is still in quarantine when the backup is made, and one has a working copy.
    if (i < files && (await keepOriginal(file.id)) !== 'KEPT') throw new Error('no original was made from a clean file');
    if (i === 2 && i < files) await readWorkingCopy(file.id);
  }
  return { caseId, stored };
}

async function make() {
  await assertEmpty(settings);
  await assertEmpty({ ...settings, DATABASE_URL: ledgerDatabase });
  const out = openSync(join(folder!, 'migrations.log'), 'w');
  const migrate = Bun.spawn({ cmd: [process.execPath, '--no-env-file', 'x', 'prisma', 'migrate', 'deploy'], env: settings as Record<string, string>, stdout: out, stderr: out });
  if ((await migrate.exited) !== 0) throw new Error(`the migrations failed, see ${join(folder!, 'migrations.log')}`);
  await store.send(new CreateBucketCommand({ Bucket: BUCKET }));
  const { default: prisma } = await import('../../src/lib/db.js');
  const { ensureDevAccounts } = await import('../../src/auth/dev-accounts.js');
  await ensureDevAccounts(prisma);

  writeFileSync(keyFile, randomBytes(32).toString('hex'), { mode: 0o600 });
  const scanner = await scannerStandIn(settings.CLAMAV_HOST!);
  try {
    await withLedger(keyFile, async (ask) => {
      for (const [number, files] of [[1, 12], [2, 5], [3, 1]] as const) {
        for (const { id, sha256Hash } of (await addCase(number, files)).stored) {
          await ask('/anchor', { type: 'EVIDENCE_HASH', resourceType: 'EvidenceFile', resourceId: id, payloadHash: sha256Hash });
        }
      }
    });
  } finally {
    await scanner.stop();
  }
  const made = await state();
  write('before.json', made);
  say(describe(made));
  say('Not real: the virus scanner is a stand-in. Not started: job runner, graph, reading services.');
}

/** A working copy is made again from the original, so a backup does not need it. */
const needed = ({ key }: { key: string }) => !key.startsWith('working/');

async function saveFiles() {
  mkdirSync(inBackup('files'));
  const list: StoredFile[] = [];
  for await (const { bytes, ...file } of filesOf(store, BUCKET)) {
    if (!needed(file)) continue;
    writeFileSync(join(inBackup('files'), file.sha256), bytes);
    list.push(file);
  }
  writeFileSync(inBackup('files.json'), JSON.stringify(list, null, 2));
  // Without this key the restored ledger can neither be checked nor continued.
  writeFileSync(inBackup('ledger-signing.key'), readFileSync(keyFile), { mode: 0o600 });
  say(`two databases, ${list.length} files and the ledger's signing key saved`);
}

/** After the backup: new work, and what a court erasure would do to a file. Only this throwaway copy is touched. */
async function change() {
  const { default: prisma } = await import('../../src/lib/db.js');
  const scanner = await scannerStandIn(settings.CLAMAV_HOST!);
  const later = await addCase(4, 2).finally(() => scanner.stop());
  const erased = read<State>('before.json').files[0]!.key;
  await store.send(new DeleteObjectCommand({ Bucket: BUCKET, Key: erased }));
  const requester = await prisma.user.findFirstOrThrow({ where: { role: 'ADMIN' } });
  const request = await prisma.erasureRequest.create({ data: { caseId: erased.split('/')[1]!, requesterId: requester.id, reason: 'Invented request' } });
  write('later.json', { caseId: later.caseId, erased, requestId: request.id });
  say('a fourth case with two files added; one stored file removed and an erasure request noted, as if a court had asked');
}

async function empty() {
  await assertEmpty(settings);
  await assertEmpty({ ...settings, DATABASE_URL: ledgerDatabase });
  say('no table in either database, no bucket in the file store');
}

async function loadFiles() {
  await store.send(new CreateBucketCommand({ Bucket: BUCKET }));
  const list = JSON.parse(readFileSync(inBackup('files.json'), 'utf8')) as StoredFile[];
  for (const { key, type, sha256 } of list) {
    const bytes = readFileSync(join(inBackup('files'), sha256));
    if (createHash('sha256').update(bytes).digest('hex') !== sha256) throw new Error(`the saved copy of ${key} is damaged`);
    await store.send(new PutObjectCommand({ Bucket: BUCKET, Key: key, Body: bytes, ContentType: type }));
  }
  say(`${list.length} files put back`);
}

async function compare() {
  const before = read<State>('before.json');
  const after = await state();
  const later = read<{ caseId: string; erased: string; requestId: string }>('later.json');
  const { default: prisma } = await import('../../src/lib/db.js');
  const { verifyAuditLog } = await import('../../src/audit/audit-verify.service.js');
  const checks: Array<{ what: string; ok: boolean; seen: string }> = [];
  const check = (what: string, ok: boolean, seen: string) => void checks.push({ what, ok, seen });

  const wrong = differences(before.main, after.main);
  check('main database: every table, row, rule and counter', wrong.length === 0, wrong.join('; ') || `${rowsOf(after.main)} rows in ${Object.keys(after.main.tables).length} tables, ${after.main.rules.count} rules`);
  const wrongLedger = differences(before.ledger, after.ledger);
  check('ledger database: the same', wrongLedger.length === 0, wrongLedger.join('; ') || `${rowsOf(after.ledger)} rows`);
  const wrongFiles = fileDifferences(before.files.filter(needed), after.files);
  check('file store: every file with the same SHA-256 and type', wrongFiles.length === 0, wrongFiles.join('; ') || `${after.files.length} files`);

  const hashes = new Map(after.files.map(({ key, sha256 }) => [key, sha256]));
  const rows = await prisma.evidenceFile.findMany({ select: { id: true, storageKey: true, sha256Hash: true } });
  const { whereItLies } = await import('../../src/evidence/copies/places.js');
  const found = await Promise.all(rows.map((row) => whereItLies(row, async (key) => hashes.get(key) ?? null, (sha256) => sha256 === null)));
  const matching = found.filter(({ answer }, i) => answer === rows[i]!.sha256Hash).length;
  check('stored files match the fingerprint in their database row', rows.length > 0 && matching === rows.length && rows.length === after.files.length, `${matching} of ${rows.length}, ${found.filter(({ storageKey }) => storageKey.startsWith('quarantine/')).length} of them in quarantine`);
  const { readWorkingCopy } = await import('../../src/evidence/copies/working-copy.js');

  const refused = await prisma.$executeRaw`DELETE FROM "audit_log"`.then(() => 'accepted', () => 'refused');
  check('the restored audit log still refuses a deletion', refused === 'refused', refused);
  await withLedger(inBackup('ledger-signing.key'), async (ask) => {
    const entries = after.ledger.tables.ledger_entry!.rows;
    const chain = await ask(`/anchor/verify-chain?fromSeq=1&toSeq=${entries}`);
    check('ledger chain and signatures, with the restored key', chain.intact && chain.checkedCount === entries, `${chain.checkedCount} of ${entries} entries`);
    const log = await verifyAuditLog();
    check('audit log chain, checked by the server', log.status === 'valid', `${log.checkedCount} entries, ${log.invalidCount} wrong`);
  });

  const copied = await prisma.storedCopy.findFirstOrThrow({ where: { place: 'WORKING' } });
  const again = createHash('sha256').update(await readWorkingCopy(copied.evidenceFileId)).digest('hex') === copied.sha256;
  check('a working copy, which was not in the backup, is made again', again, again ? 'made' : 'other bytes');

  const lost = (await prisma.case.count({ where: { id: later.caseId } })) === 0;
  const back = hashes.has(later.erased);
  const forgotten = (await prisma.erasureRequest.count({ where: { id: later.requestId } })) === 0;
  for (const { what, ok, seen } of checks) say(`${ok ? 'ok   ' : 'WRONG'} ${what}: ${seen}`);
  say('What a restore does to later work (expected, and the reason for the rules in backups.md):');
  say(`   the case added after the backup is ${lost ? 'gone' : 'still there'}`);
  say(`   the file removed after the backup is ${back ? 'BACK' : 'not back'}, and the erasure request is ${forgotten ? 'gone from the database' : 'still there'}`);
  write('drill.json', { finishedAt: new Date().toISOString(), restored: describe(after), checks, afterBackup: { laterCaseGone: lost, removedFileBack: back, erasureRequestGone: forgotten } });
  if (checks.some(({ ok }) => !ok) || !lost || !back || !forgotten) throw new Error('what came back is not what was saved');
}

const steps: Record<string, () => Promise<void>> = { make, 'save-files': saveFiles, change, empty, 'load-files': loadFiles, compare };
const step = steps[process.argv[2] ?? ''];
if (!step) {
  console.error(`Give a step: ${Object.keys(steps).join(', ')}.`);
  process.exit(1);
}
try {
  await step();
} catch (error) {
  console.error(`   ${error instanceof Error ? error.message : error}`);
  process.exit(1);
}
process.exit(0);
