/** The collected records are a hash chain like the audit log. Shared by the recorder, which writes it, and the server, which checks it. */
import { createHash } from 'crypto';
import { GENESIS, stable } from '../audit/audit-chain.js';

export type RecordSource = 'FILES' | 'DATABASE_LOG' | 'DATABASE_ROWS' | 'COLLECTOR';

export type RecordKind =
  | 'WRITE' | 'DELETE' | 'BULK_DELETE' | 'STORE_RULES' // the file store
  | 'CONNECTED' | 'DISCONNECTED' | 'SIGN_IN_FAILED' | 'STATEMENT' | 'REFUSED' | 'SETTING' // the database's own log
  | 'ROW' | 'SCHEMA' // the triggers
  | 'STARTED' | 'UNREADABLE' | 'GAP' | 'HEARTBEAT'; // the records themselves

export interface NewRecord {
  source: RecordSource;
  kind: RecordKind;
  at: Date;
  account?: string | null;
  address?: string | null;
  program?: string | null;
  target?: string | null;
  result?: string | null;
  detail?: Record<string, unknown>;
  sourceRef?: string | null;
}

export interface ChainedRecord {
  seq: bigint;
  source: string;
  kind: string;
  at: Date;
  account: string | null;
  address: string | null;
  program: string | null;
  target: string | null;
  result: string | null;
  detail: unknown;
  sourceRef: string | null;
  recordedAt: Date;
  prevHash: string;
  entryHash: string;
}

export function recordHash(row: Omit<ChainedRecord, 'entryHash' | 'prevHash'>, prevHash: string): string {
  const payload = JSON.stringify([
    row.seq.toString(), row.source, row.kind, row.at.toISOString(), row.account, row.address, row.program, row.target, row.result,
    stable(row.detail), row.sourceRef, row.recordedAt.toISOString(),
  ]);
  return createHash('sha256').update(payload).update(prevHash).digest('hex');
}

/** A database column holds no NUL, and a name that somebody chose may hold anything. */
const clean = (value: string | null | undefined, max = 1024) => value ? value.replaceAll('\0', '\\0').slice(0, max) : null;

export function chain(records: NewRecord[], head: { seq: bigint; entryHash: string } | null, now: Date): ChainedRecord[] {
  let seq = head?.seq ?? 0n;
  let prevHash = head?.entryHash ?? GENESIS;
  return records.map((record) => {
    seq += 1n;
    const row = {
      seq, source: record.source, kind: record.kind, at: record.at,
      account: clean(record.account, 200), address: clean(record.address, 100), program: clean(record.program, 200),
      target: clean(record.target), result: clean(record.result, 200), detail: record.detail ?? {},
      sourceRef: record.sourceRef ?? null, recordedAt: now,
    };
    const entryHash = recordHash(row, prevHash);
    const chained = { ...row, prevHash, entryHash };
    prevHash = entryHash;
    return chained;
  });
}

/** Numbers of the records where a record was changed, removed or added in between. */
export function checkRecords(rows: ChainedRecord[], before: { seq: bigint; entryHash: string } | null): { broken: string[]; head: { seq: bigint; entryHash: string } | null } {
  const broken: string[] = [];
  let head = before;
  for (const row of rows) {
    const follows = row.seq === (head?.seq ?? 0n) + 1n && row.prevHash === (head?.entryHash ?? GENESIS);
    if (!follows || recordHash(row, row.prevHash) !== row.entryHash) broken.push(row.seq.toString());
    head = { seq: row.seq, entryHash: row.entryHash };
  }
  return { broken, head };
}
