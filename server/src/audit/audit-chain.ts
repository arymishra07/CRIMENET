/**
 * The audit log is a hash chain: each row's hash covers its own content and the previous row's
 * hash, so changing, removing or reordering a row is detectable. One function computes the hash,
 * used by both the writer and the verifier.
 */
import crypto from 'node:crypto';

export const GENESIS = 'GENESIS';

export interface ChainedFields {
  actorType: string;
  userId?: string | null;
  action: string;
  outcome: string;
  requestId: string;
  sessionId?: string | null;
  userAgent?: string | null;
  caseId?: string | null;
  purpose?: string | null;
  resourceType: string;
  resourceId?: string | null;
  ipAddress?: string | null;
  metadata?: unknown;
  before?: unknown;
  after?: unknown;
  createdAt: Date;
}

/** JSON with sorted keys: the database returns JSON columns with its own key order. */
export function stable(value: unknown): unknown {
  if (value === undefined || value === null) return null;
  if (typeof value === 'bigint') return value.toString();
  if (typeof (value as { toJSON?: unknown }).toJSON === 'function') return stable((value as { toJSON(): unknown }).toJSON());
  if (Array.isArray(value)) return value.map(stable);
  if (typeof value !== 'object') return value;
  const source = value as Record<string, unknown>;
  return Object.fromEntries(
    Object.keys(source)
      .filter((key) => source[key] !== undefined)
      .sort()
      .map((key) => [key, stable(source[key])]),
  );
}

export function entryHash(row: ChainedFields, prevHash: string): string {
  const fields: (keyof ChainedFields)[] = [
    'actorType', 'userId', 'action', 'outcome', 'requestId', 'sessionId', 'userAgent', 'caseId',
    'purpose', 'resourceType', 'resourceId', 'ipAddress', 'metadata', 'before', 'after',
  ];
  const payload = JSON.stringify([...fields.map((key) => stable(row[key])), row.createdAt.toISOString()]);
  return crypto.createHash('sha256').update(payload).update(prevHash).digest('hex');
}

export interface ChainFailure {
  seq: number;
  type: 'link' | 'content';
}

export type ChainRow = ChainedFields & { seq: bigint | number; prevHash: string | null; entryHash: string };

/** Feed rows in ascending `seq`; `previous` carries across batches. */
export function checkRows(rows: ChainRow[], previous: string = GENESIS): { failures: ChainFailure[]; head: string } {
  const failures: ChainFailure[] = [];
  let head = previous;
  for (const row of rows) {
    if (row.prevHash !== head) failures.push({ seq: Number(row.seq), type: 'link' });
    if (entryHash(row, row.prevHash ?? '') !== row.entryHash) failures.push({ seq: Number(row.seq), type: 'content' });
    head = row.entryHash;
  }
  return { failures, head };
}
