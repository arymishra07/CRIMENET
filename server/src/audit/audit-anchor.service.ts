/**
 * Once a day the audit entries written since the last batch are hashed together and the hash is put
 * on the ledger, which has its own database. Rewriting an old entry and every hash after it keeps
 * the chain in one database consistent, but it cannot match what the ledger already holds.
 */
import crypto from 'node:crypto';
import prisma from '../lib/db.js';
import { anchorOnLedger, listLedgerBatches, type LedgerBatch } from '../ledger/ledger-client.service.js';
import { entryHash, type ChainRow } from './audit-chain.js';

const PAGE = 1000;
const RANGE = /^(\d+)-(\d+)$/;

/** The hash of every entry in the range, recomputed from the content the database holds now. */
async function batchHash(from: bigint, to?: bigint) {
  const hash = crypto.createHash('sha256');
  let after = from - 1n;
  let last: bigint | null = null;
  let count = 0;
  for (;;) {
    const rows = await prisma.auditLog.findMany({
      where: { seq: { gt: after, ...(to === undefined ? {} : { lte: to }) } },
      orderBy: { seq: 'asc' },
      take: PAGE,
    });
    for (const row of rows as unknown as ChainRow[]) {
      hash.update(`${row.seq}:${entryHash(row, row.prevHash ?? '')}\n`);
    }
    count += rows.length;
    if (rows.length > 0) {
      after = BigInt(rows[rows.length - 1]!.seq);
      last = after;
    }
    if (rows.length < PAGE) break;
  }
  return { digest: hash.digest('hex'), first: from, last, count };
}

const rangeEnd = (batch: LedgerBatch) => BigInt(RANGE.exec(batch.resourceId ?? '')?.[2] ?? 0);

export async function anchorAuditBatch(): Promise<{ status: 'anchored'; range: string; entries: number } | { status: 'nothing-new' }> {
  const earlier = await listLedgerBatches('AUDIT_BATCH');
  if (!earlier) throw new Error('The ledger cannot be read, so the audit batch is not anchored yet');
  const from = earlier.reduce((max, batch) => (rangeEnd(batch) > max ? rangeEnd(batch) : max), 0n) + 1n;

  const { digest, last, count } = await batchHash(from);
  if (last === null) return { status: 'nothing-new' };

  const range = `${from}-${last}`;
  const result = await anchorOnLedger({ type: 'AUDIT_BATCH', resourceType: 'AuditLog', resourceId: range, payloadHash: digest });
  if (!result) throw new Error(`The ledger did not take the audit batch ${range}`);

  await prisma.ledgerAnchor.create({
    data: { ledgerSeq: BigInt(result.seq), ledgerEntryId: result.id, resourceType: 'AuditLog', resourceId: range, anchorType: 'AUDIT_BATCH' },
  });
  return { status: 'anchored', range, entries: count };
}

export interface AnchoredCheck {
  /** false: the ledger could not be asked, so nothing was compared. */
  available: boolean;
  checked: number;
  /** Entry ranges that no longer give the anchored hash. */
  mismatched: string[];
}

export async function verifyAnchoredBatches(): Promise<AnchoredCheck> {
  const batches = await listLedgerBatches('AUDIT_BATCH');
  if (!batches) return { available: false, checked: 0, mismatched: [] };

  const mismatched: string[] = [];
  let checked = 0;
  for (const batch of batches) {
    const range = RANGE.exec(batch.resourceId ?? '');
    if (!range) continue;
    const { digest } = await batchHash(BigInt(range[1]!), BigInt(range[2]!));
    checked += 1;
    if (digest !== batch.payloadHash) mismatched.push(batch.resourceId!);
  }
  return { available: true, checked, mismatched };
}
