/** Goes through newly collected records and opens an incident for each change that the application did not make. */
import prisma from '../lib/db.js';
import { env } from '../env.js';
import { accountList, lastBeat, type AccountList } from './accounts.js';
import { announcementsFor, useNotes } from './announcements.js';
import { readGap, SILENT_AFTER_MS } from './gaps.js';
import { lockFile, openOrExtend } from './incidents.js';
import { checkStoredFile } from './stored-check.js';
import { suspicionOf, tableAndId, type CollectedRecord, type Known, type Suspicion } from './suspicion.js';

const AT_ONCE = 500;
const WANTED = { source: true, kind: true, at: true, account: true, target: true, result: true, detail: true } as const;

type Numbered = CollectedRecord & { seq: bigint };

/** Looks up, for a group of records, everything that the rules ask about. */
export async function lookUp(records: Numbered[], accounts: AccountList): Promise<{ of: (record: Numbered) => Known; notes: Map<bigint, string> }> {
  const targets = records.map((record) => record.target).filter((target) => target !== null);
  // The name of a copy says which file it is of, also when its row is gone or was never written.
  const copies = new Map(targets.flatMap((target) => { const [place, id, name] = target.split('/'); return name && (place === 'quarantine' || place === 'working') ? [[target, id!] as const] : []; }));
  const files = await prisma.evidenceFile.findMany({
    where: { OR: [{ storageKey: { in: targets } }, { id: { in: [...targets.map((target) => tableAndId(target)[1]), ...copies.values()] } }] },
    select: { id: true, caseId: true, uploadedAt: true, storageKey: true },
  });
  const stored = await prisma.storedCopy.findMany({
    where: { evidenceFileId: { in: files.map(({ id }) => id) }, place: { in: ['QUARANTINE', 'ORIGINAL'] } }, select: { evidenceFileId: true, place: true, storageKey: true, state: true, madeAt: true },
  });
  const inQuarantine = new Map(stored.filter(({ place, state }) => place === 'QUARANTINE' && state !== 'REMOVED').map((copy) => [copy.storageKey, copy.evidenceFileId]));
  const keptAt = new Map(stored.filter(({ place }) => place === 'ORIGINAL').map((copy) => [copy.evidenceFileId, copy.madeAt]));
  const announcements = await announcementsFor(records, env.S3_ACCESS_KEY_ID);
  const ended = [
    ...await prisma.firIntake.findMany({ where: { storageKey: { in: targets }, bytesRemovedAt: { not: null } }, select: { storageKey: true } }),
    // A recording is removed only after its upload has ended, and never when evidence is stored under its name.
    ...await prisma.recordingUpload.findMany({ where: { storageKey: { in: targets }, endedAt: { not: null } }, select: { storageKey: true } }),
  ];
  const writes = await prisma.directRecord.groupBy({ by: ['target'], where: { target: { in: files.map((file) => file.storageKey) }, kind: 'WRITE', result: 'DONE' }, _min: { seq: true } });
  const firstWrites = new Set(writes.map((write) => write._min.seq));
  const byKey = new Map(files.map((file) => [file.storageKey, file]));
  const byId = new Map(files.map((file) => [file.id, file]));
  const notKept = new Set(ended.map(({ storageKey }) => storageKey));
  const of = (record: Numbered): Known => {
    const target = record.target ?? '';
    const file = (record.source === 'FILES' ? byKey.get(target) ?? byId.get(inQuarantine.get(target) ?? '') : byId.get(tableAndId(target)[1])) ?? null;
    return {
      kindOf: accounts.kindOf, separate: accounts.separate.DATABASE, applicationKey: env.S3_ACCESS_KEY_ID,
      file: file && { ...file, keptAt: keptAt.get(file.id) ?? null }, caseId: (record.source === 'FILES' && byId.get(copies.get(target) ?? '')?.caseId) || null,
      announced: announcements.has(record), firstWrite: firstWrites.has(record.seq), notKept: notKept.has(target),
    };
  };
  return { of, notes: announcements.notes };
}

interface Group { suspicion: Suspicion; from: Date; to: Date }

async function open({ suspicion, from, to }: Group): Promise<void> {
  if (!suspicion.evidenceFileId) return openOrExtend(suspicion, { from, to }, null, true);
  // The bytes are looked at right away: this is the shortest time in which a change can be found.
  const checked = await checkStoredFile(suspicion.evidenceFileId);
  if (checked?.found.check === 'ERROR') await lockFile(suspicion.evidenceFileId);
  const since = checked && checked.since < from ? checked.since : from;
  await openOrExtend(suspicion, { from: since, to: checked ? new Date() : to }, checked?.found ?? null, true);
}

export async function judgeNewRecords(): Promise<{ judged: number; suspicious: number }> {
  const accounts = await accountList();
  const total = { judged: 0, suspicious: 0 };
  const began = await prisma.directRecord.findFirst({ where: { kind: 'HEARTBEAT' }, orderBy: { seq: 'asc' }, select: { seq: true } });
  for (;;) {
    const { judgedSeq } = await prisma.directWatch.findUniqueOrThrow({ where: { id: 1 } });
    const records = await prisma.directRecord.findMany({ where: { seq: { gt: judgedSeq } }, orderBy: { seq: 'asc' }, take: AT_ONCE, select: { seq: true, ...WANTED } });
    if (records.length === 0) return total;
    const known = await lookUp(records, accounts);
    const groups = new Map<string, Group>();
    for (const record of records) {
      const suspicion = suspicionOf(record, known.of(record));
      if (!suspicion) continue;
      // Before the recorder ran for the first time, a change to the watch was its installation.
      if ((suspicion.kind === 'PROTECTION' || suspicion.kind === 'RECORDS') && (!began || record.seq < began.seq)) continue;
      total.suspicious += 1;
      const from = (record.kind === 'GAP' ? readGap(record)?.from : null) ?? record.at;
      const group = groups.get(suspicion.subject);
      if (!group) groups.set(suspicion.subject, { suspicion, from, to: record.at });
      else {
        if (from < group.from) group.from = from;
        if (record.at > group.to) group.to = record.at;
      }
    }
    for (const group of groups.values()) await open(group);
    await useNotes(known.notes);
    await prisma.directWatch.update({ where: { id: 1 }, data: { judgedSeq: records.at(-1)!.seq } });
    total.judged += records.length;
  }
}

/** The recorder cannot say itself that it has stopped. */
export async function watchRecorder(now = new Date()): Promise<boolean> {
  const last = await lastBeat();
  if (!last || now.getTime() - last.at.getTime() <= SILENT_AFTER_MS) return false;
  await openOrExtend({ subject: 'records:COLLECTOR', kind: 'RECORDS', evidenceFileId: null, caseId: null }, { from: last.at, to: now }, null, false);
  return true;
}
