/** Which collected records mean that something was changed without the application. No database here: what has to be looked up is given. */

export type OutsideKind = 'FILE' | 'OBJECT' | 'ROWS' | 'PROTECTION' | 'RECORDS';

/** Store and database may run on two machines. */
export const CLOCK_SLACK_MS = 5000;

export interface Known {
  /** What an account in the list is for; null for one that is not in it. */
  kindOf(store: 'DATABASE' | 'FILES', name: string): string | null;
  /** The stack has separate accounts in the database. */
  separate: boolean;
  /** The account with which the application uses the file store. */
  applicationKey: string;
  /** The evidence file whose original has this name, that still lies in quarantine under it, or whose row this is. */
  file: { id: string; caseId: string; uploadedAt: Date; storageKey: string; keptAt: Date | null } | null;
  /** The case of the file whose working copy has this name. */
  caseId: string | null;
  /** The application wrote this down before it did it. Null: the record is from the time before it did so. */
  announced: boolean | null;
  /** No earlier write to that name is recorded. */
  firstWrite: boolean;
  /** The place of a file that became no evidence and that the application takes away: an FIR that never got a case, or a recording that failed its check. */
  notKept: boolean;
}

export interface CollectedRecord {
  source: string;
  kind: string;
  at: Date;
  account: string | null;
  target: string | null;
  result: string | null;
  detail: unknown;
}

export interface Suspicion { subject: string; kind: OutsideKind; evidenceFileId: string | null; caseId: string | null }

interface RowDetail { txid?: string; operation?: string; columns?: string[]; fixedColumn?: boolean; caseId?: string; switches?: boolean; oddName?: boolean }

export const detailOf = (record: { detail: unknown }) => (record.detail ?? {}) as RowDetail;
/** Tables that hold the watch itself. */
const OWN_TABLES = ['announced_write', 'direct_account', 'direct_record', 'direct_watch', 'stored_file_check', 'outside_change'];
const FILE_TABLES = ['evidence_file', 'evidence_version'];

export function tableAndId(target: string | null): [table: string, id: string] {
  const [table = '', ...id] = (target ?? '').split(':');
  return [table, id.join(':')];
}

const PROTECTION: Suspicion = { subject: 'protection', kind: 'PROTECTION', evidenceFileId: null, caseId: null };
const missing = (source: string): Suspicion => ({ subject: `records:${source}`, kind: 'RECORDS', evidenceFileId: null, caseId: null });

/**
 * Everything the application writes or removes passes storage/announced-write.ts, which writes it down first. So exactly
 * that is accepted. An original is made once: after that no write to it is, and its removal never is.
 */
function announced(record: CollectedRecord, known: Known): boolean {
  if (record.account !== known.applicationKey || (record.kind !== 'WRITE' && record.kind !== 'DELETE')) return false;
  const original = known.file && record.target === known.file.storageKey ? known.file : null;
  if (original && (record.kind === 'DELETE' || (original.keptAt && record.at.getTime() > original.keptAt.getTime() + CLOCK_SLACK_MS))) return false;
  if (known.announced !== null) return known.announced;
  // Before that, an original was written once, before the row of the file existed.
  if (known.file) return record.kind === 'WRITE' && known.firstWrite && record.at.getTime() <= known.file.uploadedAt.getTime() + CLOCK_SLACK_MS;
  return record.kind === 'WRITE' || (record.kind === 'DELETE' && known.notKept);
}

function storeSuspicion(record: CollectedRecord, known: Known): Suspicion | null {
  if (record.result !== 'DONE' || announced(record, known)) return null;
  if (known.file) return { subject: `file:${known.file.id}`, kind: 'FILE', evidenceFileId: known.file.id, caseId: known.file.caseId };
  return { subject: `object:${record.target ?? '*'}`, kind: 'OBJECT', evidenceFileId: null, caseId: known.caseId };
}

function rowSuspicion(record: CollectedRecord, known: Known): Suspicion | null {
  const detail = detailOf(record);
  const [table] = tableAndId(record.target);
  if (OWN_TABLES.includes(table)) return PROTECTION;
  const migrates = known.kindOf('DATABASE', record.account ?? '') === 'MIGRATION';
  if (migrates && (detail.operation === 'INSERT' || (detail.operation === 'UPDATE' && !detail.fixedColumn))) return null;
  if (FILE_TABLES.includes(table) && known.file) return { subject: `file:${known.file.id}`, kind: 'FILE', evidenceFileId: known.file.id, caseId: known.file.caseId };
  return { subject: `rows:${detail.txid}`, kind: 'ROWS', evidenceFileId: null, caseId: detail.caseId ?? null };
}

function schemaSuspicion(record: CollectedRecord, known: Known): Suspicion | null {
  if (detailOf(record).columns?.length) return PROTECTION;
  const kind = known.kindOf('DATABASE', record.account ?? '');
  return known.separate && kind !== 'ROOT' && kind !== 'MIGRATION' ? PROTECTION : null;
}

export function suspicionOf(record: CollectedRecord, known: Known): Suspicion | null {
  // A name made to look like another record, whether or not the store took it.
  if (detailOf(record).oddName) return missing(record.source);
  switch (record.kind) {
    case 'WRITE': case 'DELETE': case 'BULK_DELETE': return storeSuspicion(record, known);
    case 'ROW': return rowSuspicion(record, known);
    case 'SCHEMA': return schemaSuspicion(record, known);
    case 'SETTING': return PROTECTION;
    case 'STATEMENT': return detailOf(record).switches ? PROTECTION : null;
    case 'STORE_RULES': return record.result === 'DONE' ? PROTECTION : null;
    case 'UNREADABLE': return missing(record.source);
    case 'GAP': return record.result?.startsWith('PROTECTION') ? PROTECTION : missing(record.source);
    default: return null;
  }
}
