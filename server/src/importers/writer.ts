/**
 * Writes imported rows, a batch at a time. A row that is on record already is left out by its fingerprint.
 * The graph follows through the outbox, never by a write from here.
 */
import { createHash } from 'node:crypto';
import Decimal from 'decimal.js';
import { SourceReliabilityTier } from '../generated/prisma/client.js';
import prisma from '../lib/db.js';
import { calculateSourceReliability } from '../security/source-reliability.service.js';
import { commonPlaces } from './cell-place.js';
import { validateIfsc } from './normalise-misc.js';
import type { NormalisedCdrRow, NormalisedTxRow } from './types.js';

const BATCH_SIZE = 5000;

// What a freshly imported record is worth: by the kind of source, before anything corroborates it.
const weightOf = (sourceType: 'CDR' | 'BANK') =>
  calculateSourceReliability({ sourceType, corroborationCount: 0, historicalAccuracy: 0 });

export interface WriteResult {
  inserted: number;
  skipped: number;
}

/** Where the rows come from. */
export interface RowSource {
  evidenceFileId: string;
  /** Set when the file has more than one sheet. */
  sheet?: string;
}

function* batchesOf<Item>(items: Item[]): Generator<Item[]> {
  for (let at = 0; at < items.length; at += BATCH_SIZE) yield items.slice(at, at + BATCH_SIZE);
}

/** The phones with these numbers, new ones created. Names of senders ("SENDER:") are kept like numbers. */
async function phoneIds(numbers: Set<string>): Promise<Map<string, string>> {
  const ids = new Map<string, string>();
  for (const batch of batchesOf([...numbers])) {
    await prisma.phone.createMany({ data: batch.map((number) => ({ number })), skipDuplicates: true });
    const phones = await prisma.phone.findMany({ where: { number: { in: batch } }, select: { id: true, number: true } });
    for (const { id, number } of phones) ids.set(number, id);
  }
  return ids;
}

interface Sighting {
  number: string;
  imei: string;
  imsi: string | null;
  imsiSeen: Date | null;
  firstSeen: Date;
  lastSeen: Date;
}

// Only the target subscriber's IMEI and IMSI are known. Every row counts: a number can change
// handsets within one file, and it may first appear as the other party.
function deviceSightings(rows: NormalisedCdrRow[]): Sighting[] {
  const found = new Map<string, Sighting>();
  for (const { aParty, bParty, targetMsisdn, imei, imsi, occurredAtUtc: at } of rows) {
    if (!imei || (targetMsisdn !== aParty && targetMsisdn !== bParty)) continue;
    const key = `${targetMsisdn}|${imei}`;
    const seen = found.get(key) ?? { number: targetMsisdn, imei, imsi: null, imsiSeen: null, firstSeen: at, lastSeen: at };
    if (at < seen.firstSeen) seen.firstSeen = at;
    if (at > seen.lastSeen) seen.lastSeen = at;
    if (imsi && (!seen.imsiSeen || at >= seen.imsiSeen)) Object.assign(seen, { imsi, imsiSeen: at });
    found.set(key, seen);
  }
  return [...found.values()];
}

async function recordSighting(phoneId: string, seen: Sighting, source: string): Promise<void> {
  const { imei, firstSeen, lastSeen } = seen;
  const imsi = seen.imsi ?? undefined;
  await prisma.phoneDeviceHistory.upsert({
    where: { phoneId_imei: { phoneId, imei } },
    create: { phoneId, imei, imsi, firstSeen, lastSeen, source },
    update: { imsi },
  });
  // Files arrive in any order, so an import only ever widens the period.
  await prisma.phoneDeviceHistory.updateMany({ where: { phoneId, imei, firstSeen: { gt: firstSeen } }, data: { firstSeen } });
  await prisma.phoneDeviceHistory.updateMany({ where: { phoneId, imei, lastSeen: { lt: lastSeen } }, data: { lastSeen } });
}

/** Towers whose place the list itself names. All cases share them, so one that is on record stays as it is. */
async function addTowers(rows: NormalisedCdrRow[]): Promise<void> {
  const towers = commonPlaces(rows.flatMap((row) => row.towers ?? []));
  for (const batch of batchesOf(towers)) await prisma.cellTower.createMany({ data: batch, skipDuplicates: true });
}

export async function writeCdrBatch(rows: NormalisedCdrRow[], caseId: string, source: RowSource): Promise<WriteResult> {
  const result: WriteResult = { inserted: 0, skipped: 0 };
  if (rows.length === 0) return result;

  const phones = await phoneIds(new Set(rows.flatMap((row) => [row.aParty, row.bParty])));
  for (const seen of deviceSightings(rows)) await recordSighting(phones.get(seen.number)!, seen, source.evidenceFileId);
  await addTowers(rows);

  for (const batch of batchesOf(rows)) {
    const data = batch.map((row) => ({
      caseId,
      callerPhoneId: phones.get(row.aParty)!,
      calleePhoneId: phones.get(row.bParty)!,
      callType: row.callType,
      direction: row.direction,
      targetMsisdn: row.targetMsisdn,
      imei: row.imei ?? undefined,
      imsi: row.imsi ?? undefined,
      firstCellId: row.firstCellId ?? undefined,
      lastCellId: row.lastCellId ?? undefined,
      lac: row.lac ?? undefined,
      roamingCircle: row.roamingCircle ?? undefined,
      rawRowHash: row.rawRowHash,
      occurredAt: row.occurredAtUtc,
      durationSeconds: row.durationSeconds ?? undefined,
      sourceEvidenceId: source.evidenceFileId,
      sourceRow: row.sourceRow,
      sourcePage: row.sourcePage,
      sourceSheet: source.sheet,
      reliability: SourceReliabilityTier.HIGH,
      confidenceScore: weightOf('CDR'),
    }));

    const { count } = await prisma.callRecord.createMany({ data, skipDuplicates: true });
    result.inserted += count;
    result.skipped += batch.length - count;
  }

  return result;
}

const accountKey = (accountNumber: string, ifsc: string) => `${accountNumber}|${ifsc}`;

/**
 * The other side of a transfer, when the statement names both its account number and IFSC.
 * The first four characters of an IFSC are the bank's code, so no bank name is made up.
 */
function counterpartyOf(row: NormalisedTxRow) {
  const accountNumber = row.counterpartyAccount?.replace(/\s/g, '') ?? '';
  const ifsc = validateIfsc(row.counterpartyIfsc ?? '');
  if (!/^[A-Za-z0-9]{4,34}$/.test(accountNumber) || !ifsc) return null;
  return { accountNumber, ifsc, bankName: ifsc.slice(0, 4), holderName: row.counterpartyRaw };
}

/** The accounts on the other side, new ones created. A known account keeps its recorded details. */
async function counterpartyIds(rows: NormalisedTxRow[]): Promise<Map<string, string>> {
  const named = new Map(rows.map(counterpartyOf).filter((one) => one !== null).map((one) => [accountKey(one.accountNumber, one.ifsc), one]));
  const ids = new Map<string, string>();
  if (named.size === 0) return ids;
  await prisma.bankAccount.createMany({ data: [...named.values()], skipDuplicates: true });
  const accounts = await prisma.bankAccount.findMany({
    where: { accountNumber: { in: [...named.values()].map(({ accountNumber }) => accountNumber) } },
    select: { id: true, accountNumber: true, ifsc: true },
  });
  for (const { id, accountNumber, ifsc } of accounts) ids.set(accountKey(accountNumber, ifsc), id);
  return ids;
}

/** Two accounts can have a row with the very same words on one day, so the fingerprint names the account as well. */
const ofAccount = (accountId: string, rowHash: string) => createHash('sha256').update(`${accountId} ${rowHash}`).digest('hex');

/** Rows of this account that were taken in when the fingerprint was still made of the words alone. */
async function knownByWords(rows: NormalisedTxRow[], accountId: string, caseId: string): Promise<Set<string>> {
  const known = await prisma.transaction.findMany({
    where: {
      caseId,
      rawRowHash: { in: rows.map((row) => row.rawRowHash) },
      OR: [{ direction: 'DEBIT', fromAccountId: accountId }, { direction: 'CREDIT', toAccountId: accountId }],
    },
    select: { rawRowHash: true },
  });
  return new Set(known.map(({ rawRowHash }) => rawRowHash));
}

export async function writeTxBatch(rows: NormalisedTxRow[], accountId: string, caseId: string, source: RowSource): Promise<WriteResult> {
  const result: WriteResult = { inserted: 0, skipped: 0 };

  for (const batch of batchesOf(rows)) {
    const counterparties = await counterpartyIds(batch);
    const known = await knownByWords(batch, accountId, caseId);
    const data = batch.filter((row) => !known.has(row.rawRowHash)).map((row) => {
      const named = counterpartyOf(row);
      const otherId = named ? counterparties.get(accountKey(named.accountNumber, named.ifsc)) : undefined;
      const other = otherId === accountId ? undefined : otherId;
      return {
        caseId,
        fromAccountId: row.direction === 'DEBIT' ? accountId : other,
        toAccountId: row.direction === 'CREDIT' ? accountId : other,
        amount: new Decimal(row.amount.toString()),
        mode: row.mode,
        direction: row.direction,
        referenceNo: row.referenceNo ?? undefined,
        narration: row.narration ?? undefined,
        balanceAfter: row.balanceAfter ? new Decimal(row.balanceAfter.toString()) : undefined,
        counterpartyRaw: row.counterpartyRaw ?? undefined,
        rawRowHash: ofAccount(accountId, row.rawRowHash),
        occurredAt: row.occurredAtUtc,
        sourceEvidenceId: source.evidenceFileId,
        sourceRow: row.sourceRow,
        sourcePage: row.sourcePage,
        sourceSheet: source.sheet,
        reliability: SourceReliabilityTier.HIGH,
        confidenceScore: weightOf('BANK'),
      };
    });

    const { count } = await prisma.transaction.createMany({ data, skipDuplicates: true });
    result.inserted += count;
    result.skipped += batch.length - count;
  }

  return result;
}
