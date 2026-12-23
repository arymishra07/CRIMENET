/** Part 2: the same stack after `setup-env.ts --own-accounts`, with an account for everybody. */
import prisma from '../../src/lib/db.js';
import { readRawEnv } from '../../src/config/raw-env.js';
import { directAccessNote } from '../../src/direct-access/accounts.js';
import { bothLooked, closeChange, noteLook } from '../../src/direct-access/incidents.js';
import { watchRecorder, judgeNewRecords } from '../../src/direct-access/judge.js';
import { checkRecords, type ChainedRecord } from '../../src/direct-access/record-chain.js';
import { SILENT_AFTER_MS } from '../../src/direct-access/gaps.js';
import { accountSettings } from '../../src/direct-access/setup/account-settings.js';
import { applyAccounts, migrationUrl, storeAdmin } from '../../src/direct-access/setup/apply.js';
import { DATABASE_ACCOUNTS, putPerson, register } from '../../src/direct-access/setup/database-accounts.js';
import { changeGrants, putStoreAccount } from '../../src/direct-access/setup/store-admin.js';
import { checkStoredFile } from '../../src/direct-access/stored-check.js';
import { keepOriginal } from '../../src/evidence/copies/keep-original.js';
import { workingKey } from '../../src/evidence/copies/places.js';
import { readWorkingCopy } from '../../src/evidence/copies/working-copy.js';
import { storedSize } from '../../src/storage/parts-store.js';
import { rights } from './rights.js';
import { admin, asOwner, collect, desk, env, expectReport, failedRecording, finish, keyOf, officer, ownerUrl, recorder, recorderEnv, say, textOf, upload, waitingKey, withAccount } from './stage.js';

const settings = accountSettings(readRawEnv())!;
const addresses = { ownerUrl, store: { endpoint: env.S3_ENDPOINT!, region: 'us-east-1', bucket: env.S3_BUCKET! }, application: { name: env.S3_ACCESS_KEY_ID!, secret: env.S3_SECRET_ACCESS_KEY! } };
const recorderUrl = withAccount(DATABASE_ACCOUNTS.recorder, settings.RECORDER_DB_PASSWORD);
const root = { account: settings.S3_ROOT_ACCESS_KEY_ID, secret: settings.S3_ROOT_SECRET_ACCESS_KEY };
const ravi = { account: 'ravi', secret: 'invented-ravi-files-1' };
const address = (await desk('address')).answer!;
const openAbout = (subject: string) => prisma.outsideChange.findFirst({ where: { subject, state: 'OPEN' } });
async function look(subject: string) {
  const change = (await openAbout(subject))!;
  await noteLook(change.id, admin, 'Expected: the accounts were set up.');
  const after = await noteLook(change.id, change.caseId ? officer : { id: 'proof-auditor', role: 'AUDIT_LOGGER', policeStationId: null }, 'Seen.');
  if (change.evidenceFileId) await checkStoredFile(change.evidenceFileId);
  else if (bothLooked(after)) await closeChange(change.id);
}

await applyAccounts(settings, addresses);
await asOwner((db) => putPerson(db, 'ravi', 'invented-ravi-data-1', 'repair'));
await putStoreAccount(storeAdmin(settings, addresses), ravi.account, ravi.secret);
await changeGrants(storeAdmin(settings, addresses), [{ name: 'ravi', right: 'REPAIR' }]);
await asOwner((db) => register(db, 'FILES', 'ravi', 'PERSON'));
await prisma.user.create({ data: { id: 'proof-auditor', name: 'Auditor', email: 'auditor@example.org', role: 'AUDIT_LOGGER' } });

let collector = await recorder(recorderUrl);
await collect(collector);
say('setting up accounts is itself reported once', (await openAbout('protection')) !== null);
await look('protection');
await applyAccounts(settings, addresses);
await collect(collector);
await collector.beat();
await collect(collector);
say('setting up again changes and reports nothing', (await openAbout('protection')) === null);

const ids = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'n'];
for (const id of ids) { await upload(id); await checkStoredFile(id); }
say('ordinary work with the separate accounts raises nothing', (await collect(collector)) === 0);

await desk('put', { ...ravi, key: keyOf('a'), text: 'changed' });
await collect(collector);
await expectReport('(a) original overwritten with a second store account', 'file:a', 'ACCOUNT_RECORDED', ['ravi'], address, (report) => report.found?.changed === 'FILE' && report.named[0]!.holder === 'PERSONAL');
say('the file is locked', (await prisma.evidenceFile.findUniqueOrThrow({ where: { id: 'a' } })).changedOutsideAt !== null);

const own = { account: addresses.application.name, secret: addresses.application.secret };
await upload('o');
await upload('p', false);
await upload('q');
const copyOf = workingKey('q', keyOf('q'));
const reads = async () => (await readWorkingCopy('q')).toString() === textOf('q');
say('a working copy is made and read', await reads() && (await storedSize(copyOf)) !== null);
say('a recording that failed its check is removed with the account of the application', await failedRecording('r'));
say('quarantine, original, working copy and removal by the application raise nothing', (await collect(collector)) === 0);
await desk('put', { ...own, key: keyOf('o'), text: 'changed' });
await desk('put', { ...own, key: waitingKey('p'), text: 'changed' });
await desk('put', { ...own, key: copyOf, text: 'changed' });
await collect(collector);
await expectReport('original overwritten with the account of the application', 'file:o', 'SHARED_ACCOUNT', [own.account], address, (report) => report.found?.changed === 'FILE');
await expectReport('file in quarantine overwritten with the account of the application', 'file:p', 'SHARED_ACCOUNT', [own.account], address, (report) => report.found?.changed === 'FILE');
await prisma.evidenceFile.update({ where: { id: 'p' }, data: { scanStatus: 'CLEAN' } });
say('no original is made from it, although a scan finds nothing', (await keepOriginal('p')) !== 'KEPT' && (await storedSize(keyOf('p'))) === null && (await storedSize(waitingKey('p'))) !== null);
await expectReport('working copy overwritten with the account of the application', `object:${copyOf}`, 'SHARED_ACCOUNT', [own.account], address);
say('it is made again from the original, and only that is read', await reads());
await desk('remove', { ...own, keys: [copyOf] });
await collect(collector);
await expectReport('working copy removed with the account of the application', `object:${copyOf}`, 'SHARED_ACCOUNT', [own.account], address, (report) => report.named.some((act) => act.operation.includes('Delete')));
say('and it is made again', await reads());
await collect(collector);

const raviUrl = withAccount('ravi', 'invented-ravi-data-1');
await desk('sql', { url: raviUrl, statements: [`UPDATE "evidence_file" SET "sha512Hash" = repeat('0', 128) WHERE "id" = 'b'`] });
await collect(collector);
await expectReport('(b) fingerprint changed with a second database account', 'file:b', 'ACCOUNT_RECORDED', ['ravi'], address, (report) => report.found?.changed === 'ROW' && report.sessions.some((s) => s.account === 'ravi' && s.address === address));

const rename = (id: string) => [`ALTER TABLE "evidence_file" DISABLE TRIGGER direct_change`, `UPDATE "evidence_file" SET "originalFileName" = 'other.txt' WHERE "id" = '${id}'`, `ALTER TABLE "evidence_file" ENABLE ALWAYS TRIGGER direct_change`];
const seen = (report: { sessions: Array<{ account: string; address: string | null }> }) => report.sessions.some((s) => s.account === 'crimenet' && s.address === address);
await desk('sql', { url: ownerUrl, statements: rename('c') });
await collect(collector);
await checkStoredFile('c');
await expectReport('(c) trigger switched off by the owner of the database', 'protection', 'SHARED_ACCOUNT', ['crimenet'], address);
await expectReport('(c) row changed while the trigger was off', 'file:c', 'SHARED_ACCOUNT', ['crimenet'], address, (report) => report.gaps.some((gap) => gap.how === 'PROTECTION_OFF') && seen(report));
await desk('sql', { url: ownerUrl, statements: [`SET log_statement = 'none'`, ...rename('d')] });
await collect(collector);
await checkStoredFile('d');
await expectReport('(c) the same with the statement log silenced', 'file:d', 'RECORDS_MISSING', [], null, seen);
await upload('j');
await checkStoredFile('j');
await desk('sql', { url: ownerUrl, statements: [`SET log_statement = 'none'`, 'ALTER EVENT TRIGGER direct_schema_change DISABLE', ...rename('j'), 'ALTER EVENT TRIGGER direct_schema_change ENABLE ALWAYS'] });
await collect(collector);
await checkStoredFile('j');
await expectReport('(limit) an owner who hides every trace: only the open session is known', 'file:j', 'NOT_RECORDED', [], null, seen);

await desk('put', { ...root, key: keyOf('e'), text: 'changed' });
await collect(collector);
await expectReport('(e) original overwritten with the root key', 'file:e', 'SHARED_ACCOUNT', [root.account], address);

await Bun.write(`/store-data/${env.S3_BUCKET}/${keyOf('f')}`, 'changed on the disk');
await collect(collector);
await checkStoredFile('f');
await expectReport('changed on the disk of the store, past every account', 'file:f', 'NOT_RECORDED', [], null);

await desk('put', { ...ravi, key: keyOf('g'), text: 'changed' });
await desk('put', { ...root, key: keyOf('g'), text: 'changed again' });
await collect(collector);
await expectReport('overwritten with two accounts in the same second', 'file:g', 'SEVERAL_ACCOUNTS', ['ravi', root.account], address);

for (const id of ['k', 'l', 'm']) await upload(id);
await desk('remove', { ...ravi, keys: [keyOf('k')] });
await desk('remove', { ...ravi, keys: [keyOf('l'), keyOf('m')] });
await collect(collector);
await expectReport('removed before it was ever checked', 'file:k', 'ACCOUNT_RECORDED', ['ravi'], address, (report) => report.found?.check === 'MISSING');
await checkStoredFile('l');
await expectReport('removed together with others: the log names only the act', 'file:l', 'ACCOUNT_RECORDED', ['ravi'], address, (report) => report.found?.check === 'MISSING' && !report.named[0]!.exact);

await desk('put', { ...ravi, key: keyOf('a'), text: textOf('a') });
await collect(collector);
await look('file:a');
say('the good copy is back and two people have looked: unlocked', (await prisma.evidenceFile.findUniqueOrThrow({ where: { id: 'a' } })).changedOutsideAt === null && (await openAbout('file:a')) === null);
await collector.beat();
say('the health view', true, await directAccessNote());
await collector.stop();

/** From here the recorder is the real process of the compose file. */
const start = () => Bun.spawn({ cmd: [process.execPath, 'src/direct-access/collector/run.ts'], env: { PATH: env.PATH!, ...recorderEnv(recorderUrl) }, stdout: 'ignore', stderr: 'inherit' });
const beats = () => prisma.directRecord.count({ where: { kind: 'HEARTBEAT' } });
async function untilBeat(before: number) { for (let i = 0; i < 60 && (await beats()) === before; i++) await Bun.sleep(500); }
let before = await beats();
let running = start();
await untilBeat(before);
running.kill('SIGTERM');
say('the recorder ends when it is told to', (await running.exited) === 0);
const stoppedAt = Date.now();
const wait = Bun.argv.includes('--wait') ? SILENT_AFTER_MS : 0;
// Without --wait the last sign of life is dated back by those three minutes instead.
if (!wait) await (await recorder(recorderUrl, () => new Date(Date.now() - SILENT_AFTER_MS))).stop();
await desk('put', { ...ravi, key: keyOf('h'), text: 'changed' });
await Bun.write(`/store-data/${env.S3_BUCKET}/${keyOf('n')}`, 'changed on the disk');
await rights(settings, addresses);
await Bun.sleep(Math.max(0, stoppedAt + wait + 3000 - Date.now()));
say('(d) the silence is noticed', await watchRecorder());
await checkStoredFile('h');
await expectReport('(d) changed while the recorder was stopped, not read yet', 'file:h', 'RECORDS_MISSING', [], null, (report) => report.gaps.some((gap) => gap.how === 'AWAY'));
before = await beats();
running = start();
await untilBeat(before);
await judgeNewRecords();
await expectReport('(d) the same, after it was started again and read the logs', 'file:h', 'ACCOUNT_RECORDED', ['ravi'], address, (report) => report.gaps.some((gap) => gap.how === 'LATE') && !report.gaps.some((gap) => gap.how === 'SILENT'));
await checkStoredFile('n');
await expectReport('(d) changed on the disk in that time: the logs were read later and show no account', 'file:n', 'NOT_RECORDED', [], null, (report) => report.gaps.every((gap) => gap.how === 'LATE'));
running.kill('SIGTERM');
await running.exited;
await desk('put', { ...ravi, key: keyOf('i'), text: 'changed' });
await Bun.write('/store-log/s3.log', '');
before = await beats();
running = start();
await untilBeat(before);
await checkStoredFile('i');
await expectReport('(d) changed while it was stopped, and the log emptied', 'file:i', 'RECORDS_MISSING', [], null, (report) => report.gaps.some((gap) => gap.how === 'LOST'));
running.kill('SIGTERM');
await running.exited;

const records = async () => (await prisma.directRecord.findMany({ orderBy: { seq: 'asc' } })) as unknown as ChainedRecord[];
const whole = checkRecords(await records(), null);
say('the chain of records is whole', whole.broken.length === 0, `${whole.head?.seq} records`);
await asOwner(async (db) => {
  await db.query('ALTER TABLE "direct_record" DISABLE TRIGGER ALL');
  await db.query(`UPDATE "direct_record" SET "account" = 'somebody' WHERE "seq" = (SELECT max("seq") - 20 FROM "direct_record")`);
});
say('a record changed by the owner breaks it', checkRecords(await records(), null).broken.length > 0);
const url = await migrationUrl(settings, ownerUrl);
const migrated = Bun.spawnSync({ cmd: [process.execPath, 'x', 'prisma', 'migrate', 'deploy'], env: { ...env, DIRECT_URL: url } });
say('migrations run with their own account', new URL(url).username === DATABASE_ACCOUNTS.migration && migrated.exitCode === 0, migrated.stdout.toString().trim().split('\n').at(-1));
finish();
