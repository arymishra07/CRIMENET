/** What both parts of the proof need: invented rows and files, the desk, the recorder, and a line for every result. */
import prisma from '../../src/lib/db.js';
import { createHash } from 'crypto';
import { Readable } from 'stream';
import { Client } from 'pg';
import type { SessionUser } from '../../src/auth/session-user.js';
import { Collector } from '../../src/direct-access/collector/collector.js';
import { recorderSettings } from '../../src/direct-access/collector/settings.js';
import type { OutsideReport } from '../../src/direct-access/direct-access.schemas.js';
import { judgeNewRecords } from '../../src/direct-access/judge.js';
import { readChange } from '../../src/direct-access/report.js';
import { keepOriginal } from '../../src/evidence/copies/keep-original.js';
import { quarantined, quarantineKey } from '../../src/evidence/copies/places.js';
import { checkRecording } from '../../src/evidence/recording-upload/check-recording.js';
import { uploadStream } from '../../src/storage/object-store.js';
import { beginObject, storedSize, storePart } from '../../src/storage/parts-store.js';

export const env = Bun.env as Record<string, string>;
export const ownerUrl = env.DIRECT_URL!;
export const withAccount = (name: string, password: string) => { const url = new URL(ownerUrl); [url.username, url.password] = [name, password]; return url.toString(); };

let failed = 0;
export function say(what: string, right: boolean, detail = ''): void {
  if (!right) failed += 1;
  console.log(`PROOF ${right ? 'ok   ' : 'WRONG'} ${what}${detail ? ` | ${detail}` : ''}`);
}
export const finish = (): never => { console.log(`PROOF ${failed ? `${failed} WRONG` : 'all right'}`); process.exit(failed ? 1 : 0); };

export async function desk(path: 'address' | 'sql' | 'put' | 'remove', body: Record<string, unknown> = {}): Promise<{ answer?: string; refused?: string }> {
  const answer = await fetch(`${env.DESK_URL}/${path}`, { method: 'POST', body: JSON.stringify(body) });
  return await answer.json() as { answer?: string; refused?: string };
}

export const admin: SessionUser = { id: 'proof-admin', role: 'ADMIN', policeStationId: null };
export const officer: SessionUser = { id: 'proof-officer', role: 'SUPERVISOR', policeStationId: 'proof-station' };

export async function people(): Promise<void> {
  await prisma.policeStation.create({ data: { id: 'proof-station', name: 'Invented', code: 'INV-1', district: 'Invented', state: 'Invented' } });
  await prisma.user.createMany({ data: [
    { id: admin.id, name: 'Admin', email: 'admin@example.org', role: 'ADMIN' },
    { id: officer.id, name: 'Officer', email: 'officer@example.org', role: 'SUPERVISOR', policeStationId: 'proof-station' },
  ] });
  await prisma.case.create({ data: { id: 'proof-case', firNumber: '1', firYear: 2026, policeStationId: 'proof-station', offenseType: 'invented', narrative: 'invented', occurredAt: new Date(), registeredAt: new Date() } });
}

export const textOf = (id: string) => `An invented statement, ${id}.`;
export const keyOf = (id: string) => `cases/proof-case/${id}/original.txt`;
export const waitingKey = (id: string) => quarantineKey(id, '.txt');
/** Does what the application does with an upload: the bytes into quarantine, then the rows, then the original. */
export async function upload(id: string, scanned = true): Promise<void> {
  const [bytes, sha] = [Buffer.from(textOf(id)), (kind: string) => createHash(kind).update(textOf(id)).digest('hex')];
  await uploadStream(waitingKey(id), bytes, 'text/plain');
  await prisma.$transaction(async (tx) => {
    const file = await tx.evidenceFile.create({ data: {
      id, caseId: 'proof-case', originalFileName: `${id}.txt`, declaredMimeType: 'text/plain', detectedMimeType: 'text/plain', sizeBytes: BigInt(bytes.length),
      sha256Hash: sha('sha256'), sha512Hash: sha('sha512'), storageKey: keyOf(id), uploadedById: officer.id,
      scanStatus: scanned ? 'CLEAN' : 'SCAN_UNAVAILABLE', ...(scanned && { scanEngine: 'invented' }),
    } });
    await tx.storedCopy.create({ data: quarantined(file, waitingKey(id)) });
    await tx.evidenceVersion.create({ data: { id, caseId: 'proof-case', sha256: sha('sha256'), documentId: id, version: 1 } });
  });
  if (scanned && (await keepOriginal(id)) !== 'KEPT') throw new Error(`No original was made of ${id}`);
}
/** A recording sent in parts whose bytes are not those that were announced. True: the store holds nothing of it any more. */
export async function failedRecording(id: string): Promise<boolean> {
  const [bytes, storageKey] = [Buffer.from(textOf(id)), quarantineKey(id, '')];
  const storeUploadId = await beginObject(storageKey);
  await storePart({ storageKey, storeUploadId }, 1, Readable.from([bytes]), bytes.length, createHash('sha256').update(bytes).digest('hex'));
  await prisma.recordingUpload.create({ data: {
    id, caseId: 'proof-case', startedById: officer.id, fileName: `${id}.mp4`, declaredMimeType: 'video/mp4', sizeBytes: BigInt(bytes.length), partBytes: 5 * 1024 * 1024, partCount: 1,
    storageKey, storeUploadId, state: 'CHECKING', endsAt: new Date(Date.now() + 3_600_000), sentAt: new Date(), checkQueuedAt: new Date(), parts: { create: { number: 1, sha256: '0'.repeat(64) } },
  } });
  const { state } = await checkRecording(id);
  const { cleanedAt } = await prisma.recordingUpload.findUniqueOrThrow({ where: { id } });
  return state === 'FAILED' && cleanedAt !== null && (await storedSize(storageKey)) === null;
}

export const recorderEnv = (databaseUrl: string) => ({
  RECORDER_DATABASE_URL: databaseUrl, STORE_LOG_FOLDER: '/store-log', DATABASE_LOG_FOLDER: '/database-log', S3_ENDPOINT: env.S3_ENDPOINT!, S3_BUCKET: env.S3_BUCKET!,
});
export async function recorder(databaseUrl: string, clock?: () => Date): Promise<Collector> {
  const collector = new Collector(recorderSettings(recorderEnv(databaseUrl)), clock);
  if (!(await collector.start())) throw new Error('Another recorder is running.');
  await collector.pass();
  await collector.beat();
  return collector;
}
/** Reads the logs, then judges as the job of every minute does. */
export async function collect(collector: Collector): Promise<number> {
  await Bun.sleep(1000);
  const problems = await collector.pass();
  if (problems.length > 0) say('the logs can be read', false, problems.join(', '));
  return (await judgeNewRecords()).suspicious;
}

const lineOf = (report: OutsideReport) => {
  const acts = report.named.map((act) => `account ${act.account} (${act.holder}) from ${act.address} with ${act.program?.slice(0, 30)} at ${act.at}: ${act.operation}`);
  const gaps = report.gaps.map((gap) => `${gap.source} ${gap.how} ${gap.from.slice(11, 19)}-${gap.to.slice(11, 19)}`);
  return `${report.attribution}; changed ${report.found?.changed ?? '-'}; ${[...new Set(acts)].slice(0, 4).join(' + ') || 'no account'}; gaps: ${gaps.join(', ') || 'none'}; sessions: ${[...new Set(report.sessions.map((s) => `${s.account}@${s.address}`))].join(', ') || 'none'}`;
};

/** The one open report about this, held against what really happened. */
export async function expectReport(what: string, subject: string, attribution: OutsideReport['attribution'], accounts: string[], address: string | null, more: (report: OutsideReport) => boolean = () => true): Promise<OutsideReport | null> {
  const change = await prisma.outsideChange.findFirst({ where: { subject, state: 'OPEN' } });
  if (!change) { say(what, false, 'no incident'); return null; }
  const report = await readChange(change.id, admin);
  const named = [...new Set(report.named.map((act) => act.account))].sort();
  const right = report.attribution === attribution && JSON.stringify(named) === JSON.stringify([...accounts].sort())
    && report.named.every((act) => act.address === address && Math.abs(Date.parse(act.at) - Date.now()) < 600_000) && more(report);
  say(what, right, lineOf(report));
  return report;
}

export async function asOwner<T>(work: (db: Client) => Promise<T>): Promise<T> {
  const db = new Client({ connectionString: ownerUrl, application_name: 'crimenet-accounts' });
  await db.connect();
  try { return await work(db); } finally { await db.end(); }
}
