/**
 * Every quarter of an hour the hash of the records collected since is put on the ledger, which has its own database:
 * whoever rewrites the records later cannot make them fit what the ledger holds. Done as in audit/audit-anchor.service.ts.
 */
import { createHash } from 'crypto';
import prisma from '../lib/db.js';
import { anchorOnLedger, listLedgerBatches, type LedgerBatch } from '../ledger/ledger-client.service.js';
import { openOrExtend } from './incidents.js';
import { checkRecords, recordHash } from './record-chain.js';

const PAGE = 1000;
const RANGE = /^(\d+)-(\d+)$/;
const TYPE = 'DIRECT_ACCESS_BATCH';

const page = (after: bigint, to?: bigint) =>
  prisma.directRecord.findMany({ where: { seq: { gt: after, ...(to === undefined ? {} : { lte: to }) } }, orderBy: { seq: 'asc' }, take: PAGE });

/** Hash of every record in the range, worked out again from what the database holds now. */
async function batchHash(from: bigint, to?: bigint): Promise<{ digest: string; last: bigint | null }> {
  const hash = createHash('sha256');
  let last: bigint | null = null;
  for (;;) {
    const rows = await page(last ?? from - 1n, to);
    for (const row of rows) hash.update(`${row.seq}:${recordHash(row, row.prevHash)}\n`);
    last = rows.at(-1)?.seq ?? last;
    if (rows.length < PAGE) return { digest: hash.digest('hex'), last };
  }
}

const rangeOf = (batch: LedgerBatch): [bigint, bigint] | null => {
  const range = RANGE.exec(batch.resourceId ?? '');
  return range ? [BigInt(range[1]!), BigInt(range[2]!)] : null;
};

export async function anchorRecords(): Promise<{ status: 'anchored'; range: string } | { status: 'nothing-new' }> {
  const earlier = await listLedgerBatches(TYPE);
  if (!earlier) throw new Error('The ledger cannot be read, so the records are not anchored yet');
  const from = earlier.reduce((most, batch) => { const end = rangeOf(batch)?.[1] ?? 0n; return end > most ? end : most; }, 0n) + 1n;
  const { digest, last } = await batchHash(from);
  if (last === null) return { status: 'nothing-new' };
  const range = `${from}-${last}`;
  const result = await anchorOnLedger({ type: TYPE, resourceType: 'DirectRecord', resourceId: range, payloadHash: digest });
  if (!result) throw new Error(`The ledger did not take the records ${range}`);
  await prisma.ledgerAnchor.create({ data: { ledgerSeq: BigInt(result.seq), ledgerEntryId: result.id, resourceType: 'DirectRecord', resourceId: range, anchorType: TYPE } });
  return { status: 'anchored', range };
}

export interface RecordCheck { records: number; broken: string[]; ledgerRead: boolean; batches: number; differing: string[] }

/** Walks the whole chain and compares it with the ledger. What does not fit is an incident of its own. */
export async function verifyRecords(): Promise<RecordCheck> {
  const check: RecordCheck = { records: 0, broken: [], ledgerRead: false, batches: 0, differing: [] };
  let head: { seq: bigint; entryHash: string } | null = null;
  for (;;) {
    const rows = await page(head?.seq ?? 0n);
    const part = checkRecords(rows, head);
    check.records += rows.length;
    check.broken.push(...part.broken.slice(0, 50 - check.broken.length));
    head = part.head;
    if (rows.length < PAGE) break;
  }
  const batches = await listLedgerBatches(TYPE);
  check.ledgerRead = batches !== null;
  let expected = 1n;
  for (const batch of batches ?? []) {
    const range = rangeOf(batch);
    if (!range) continue;
    check.batches += 1;
    const { digest } = await batchHash(range[0], range[1]);
    if (digest !== batch.payloadHash || range[0] !== expected) check.differing.push(batch.resourceId!);
    expected = range[1] + 1n;
  }
  if (check.broken.length > 0 || check.differing.length > 0) {
    const now = new Date();
    await openOrExtend({ subject: 'records:CHAIN', kind: 'RECORDS', evidenceFileId: null, caseId: null }, { from: null, to: now }, null, false);
  }
  return check;
}
