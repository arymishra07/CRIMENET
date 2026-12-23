/**
 * Hashes stored originals again, in turn, so that the time between "last known good" and "first seen changed" stays
 * short. Files that the store calls changed come first, then those never checked, then the ones checked longest ago.
 */
import { createHash } from 'crypto';
import { noteCompared, whereItLies } from '../evidence/copies/places.js';
import prisma from '../lib/db.js';
import { ledgerRead } from '../ledger/ledger-read.js';
import type { EvidenceFile } from '../generated/prisma/client.js';
import type { Found } from './direct-access.schemas.js';
import { bothLooked, closeChange, lockFile, openOrExtend } from './incidents.js';
import { hashStoredFile, listStored } from './store-reader.js';

/** What the application never changes in the row. A fingerprint of it shows a change that no trigger saw. */
const FIXED = {
  id: true, caseId: true, originalFileName: true, declaredMimeType: true, detectedMimeType: true, sizeBytes: true, sha256Hash: true, sha512Hash: true,
  storageKey: true, origin: true, uploadedById: true, uploadedAt: true,
} as const;
type FixedRow = Pick<EvidenceFile, keyof typeof FIXED>;

export function rowPrint(row: FixedRow): string {
  const values = (Object.keys(FIXED) as Array<keyof typeof FIXED>).map((key) => { const value = row[key]; return value instanceof Date ? value.toISOString() : value === null ? null : String(value); });
  return createHash('sha256').update(JSON.stringify(values)).digest('hex');
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** What the ledger, which has its own database, holds for this file. Null: nothing, or it could not be asked. */
async function onLedger(id: string): Promise<string | null> {
  const query = new URLSearchParams({ resourceType: 'EvidenceFile', resourceId: id });
  return ledgerRead<{ payloadHash: string }>(`/anchor/entry?${query}`).then((entry) => entry?.payloadHash ?? null, () => null);
}

/** Checks one file now and writes down the result. A changed or missing one is locked, and an incident is opened. */
export async function checkStoredFile(evidenceFileId: string): Promise<{ found: Found; bytes: bigint; since: Date } | null> {
  const file = await prisma.evidenceFile.findFirst({ where: { id: evidenceFileId, isTripwire: false }, select: { ...FIXED, storedCheck: true } });
  if (!file) return null;
  const before = file.storedCheck;
  const now = new Date();
  // Until its original was made after a clean scan, the file is still where it came in.
  const { storageKey, answer: present } = await whereItLies(file, hashStoredFile, ({ state }) => state === 'MISSING');
  const print = rowPrint(file);
  const rowDiffers = before?.rowPrint != null && before.rowPrint !== print;
  const hashFits = present.state === 'READ' && same(present.sha256, file.sha256Hash);
  const bytesFit = hashFits && same(present.sha512, file.sha512Hash) && present.size === file.sizeBytes;

  let changed: Found['changed'] = null;
  if (present.state === 'READ') {
    // Present bytes that the ledger confirms were not changed: then the row about them was.
    const bytesGood = bytesFit || hashFits || same((await onLedger(file.id)) ?? '', present.sha256);
    const rowBad = rowDiffers || (bytesGood && !bytesFit);
    changed = bytesGood ? (rowBad ? 'ROW' : 'NOTHING') : rowBad ? 'FILE_AND_ROW' : 'FILE';
  } else if (present.state === 'MISSING') {
    changed = rowDiffers ? 'FILE_AND_ROW' : 'FILE';
  }
  const subject = `file:${file.id}`;
  const open = await prisma.outsideChange.findFirst({ where: { subject, state: 'OPEN' } });
  // The bytes are right and only, say, the name was changed: once two people have looked, the row counts as it stands now.
  const accepted = bytesFit && rowDiffers && open !== null && bothLooked(open);
  const check = present.state !== 'READ' ? present.state : changed === 'NOTHING' || accepted ? 'MATCH' : 'MISMATCH';
  const read = present.state === 'READ' ? present : null;
  const found: Found = {
    check, changed, recordedSha256: file.sha256Hash, presentSha256: read?.sha256 ?? null, recordedSizeBytes: file.sizeBytes.toString(),
    presentSizeBytes: read?.size.toString() ?? null, storeChangedAt: read?.changedAt?.toISOString() ?? null, checkedAt: now.toISOString(),
  };
  const since = before?.lastGoodAt ?? file.uploadedAt;

  const good = check === 'MATCH';
  const result = {
    result: check, checkedAt: now, ...(good ? { lastGoodAt: now } : {}), ...(before?.rowPrint == null || good ? { rowPrint: print } : {}),
    ...(read ? { storeChangedAt: read.changedAt, sizeBytes: read.size } : {}),
  };
  if (check !== 'ERROR') await noteCompared(file, storageKey, bytesFit);
  if (check === 'MISMATCH' || check === 'MISSING') {
    await lockFile(file.id);
    const news = open !== null && (open.found as Partial<Found>).presentSha256 !== found.presentSha256;
    // It happened before it was first seen. Seeing it again does not make that time longer.
    await openOrExtend({ subject, kind: 'FILE', evidenceFileId: file.id, caseId: file.caseId }, { from: since, to: open && !news ? open.windowTo : now }, found, news);
  }
  await prisma.storedFileCheck.upsert({ where: { evidenceFileId: file.id }, create: { evidenceFileId: file.id, ...result }, update: result });
  if (good && open && bothLooked(open)) await closeChange(open.id);
  return { found, bytes: read?.size ?? 0n, since };
}

const PAGES_PER_ROUND = 10;
const AGAIN_AFTER_MS = 3_600_000;

/** Files whose size or time in the store is not what the last check saw. Also moves on through the list of the store. */
async function changedInStore(): Promise<string[]> {
  const { listAfter } = await prisma.directWatch.findUniqueOrThrow({ where: { id: 1 } });
  let after = listAfter;
  const suspects: string[] = [];
  for (let page = 0; page < PAGES_PER_ROUND; page++) {
    const { objects, last } = await listStored(after);
    const listed = new Map(objects.map((object) => [object.key, object]));
    const inQuarantine = new Map((await prisma.storedCopy.findMany({
      where: { storageKey: { in: [...listed.keys()] }, place: 'QUARANTINE', state: { not: 'REMOVED' } }, select: { evidenceFileId: true, storageKey: true },
    })).map((copy) => [copy.evidenceFileId, copy.storageKey]));
    const files = await prisma.evidenceFile.findMany({
      where: { OR: [{ storageKey: { in: [...listed.keys()] } }, { id: { in: [...inQuarantine.keys()] } }], isTripwire: false },
      select: { id: true, storageKey: true, storedCheck: { select: { storeChangedAt: true, sizeBytes: true } } },
    });
    const differing = files.flatMap(({ id, storageKey, storedCheck }) => {
      const now = (listed.get(storageKey) ?? listed.get(inQuarantine.get(id)!))!;
      // Never checked files have their own turn.
      const unchanged = !storedCheck || (storedCheck.sizeBytes === now.size && Math.abs((storedCheck.storeChangedAt?.getTime() ?? 0) - (now.changedAt?.getTime() ?? 0)) < 1000);
      return unchanged ? [] : [{ id, at: now.changedAt?.getTime() ?? 0 }];
    });
    suspects.push(...differing.sort((a, b) => b.at - a.at).map(({ id }) => id));
    after = last;
    if (!last) break;
  }
  await prisma.directWatch.update({ where: { id: 1 }, data: { listAfter: after } });
  return suspects;
}

export interface Round { checked: number; bad: number; notChecked: number; bytes: string }

/** One round, ended by whichever comes first: this many bytes, or this much time. The next one goes on from there. */
export async function checkStoredFiles(maxBytes: bigint, maxMs: number): Promise<Round> {
  const until = Date.now() + maxMs;
  const round = { checked: 0, bad: 0, notChecked: 0 };
  const done = new Set<string>();
  let bytes = 0n;
  const over = () => bytes >= maxBytes || Date.now() >= until;
  const check = async (ids: string[]) => {
    for (const id of ids) {
      if (over()) return;
      if (done.has(id)) continue;
      done.add(id);
      const result = await checkStoredFile(id);
      if (!result) continue;
      bytes += result.bytes;
      round.checked += 1;
      if (result.found.check === 'ERROR') round.notChecked += 1;
      else if (result.found.check !== 'MATCH') round.bad += 1;
    }
  };
  await check(await changedInStore());
  while (!over()) {
    const fresh = await prisma.evidenceFile.findMany({
      where: { storedCheck: null, isTripwire: false }, orderBy: { uploadedAt: 'desc' }, take: 100, select: { id: true },
    });
    const ids = fresh.length > 0 ? fresh.map(({ id }) => id) : (await prisma.storedFileCheck.findMany({
      where: { checkedAt: { lt: new Date(Date.now() - AGAIN_AFTER_MS) } }, orderBy: { checkedAt: 'asc' }, take: 100, select: { evidenceFileId: true },
    })).map(({ evidenceFileId }) => evidenceFileId);
    if (ids.every((id) => done.has(id))) break;
    await check(ids);
  }
  return { ...round, bytes: bytes.toString() };
}
