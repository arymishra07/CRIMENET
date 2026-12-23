/** One case's events in time order, built only from stored records. */
import { callWords } from '../cdr/call-words.js';
import { kindOf } from '../evidence/what-file-is.js';
import prisma from '../lib/db.js';
import type { TextMask } from '../sensitive/protected-text.js';
import { hasTimeOfDay } from '../utils/ist.js';

export const PER_SOURCE_LIMIT = 500;
const ADDED = { EVIDENCE: 'Evidence added', FIR: 'FIR added', FIR_SUSPECTED: 'File added that looks like an FIR' } as const;

export interface CaseEvent {
  id: string;
  caseId: string;
  type: 'call' | 'message' | 'transaction' | 'evidence_upload' | 'note' | 'decision';
  title: string;
  summary?: string;
  timestamp: string;
  /** The statement gives the day and no time. */
  dateOnly?: boolean;
  /** `row` is the line of the source file. Null: the import did not write it down. */
  provenance?: { sourceType: string; sourceId: string; sourceTitle: string; recordedAt: string; row?: number | null };
}

/** A kind of record of which only the newest are in the answer. */
export interface TimelineCut {
  kind: 'file' | 'call' | 'transfer' | 'journal';
  shown: number;
  total: number;
  /** The oldest one that is shown. Nothing can be said about the time before it. */
  from: string;
}

export interface TimelineWindow {
  from?: Date;
  /** Not part of the window itself. */
  to?: Date;
}

const money = (amount: { toFixed: (digits: number) => string }, currency: string) =>
  new Intl.NumberFormat('en-IN', { style: 'currency', currency }).format(Number(amount.toFixed(2)));

const source = { select: { id: true, originalFileName: true, uploadedAt: true } };

type Store = Pick<typeof prisma, 'evidenceFile' | 'callRecord' | 'transaction' | 'caseJournalEntry'>;

/** `mask` takes protected people out of what files, notes and statements say. */
export async function getCaseTimeline(caseId: string, db: Store = prisma, window: TimelineWindow = {}, mask: TextMask = (text) => text) {
  const lastFour = (account?: string | null) => {
    if (!account) return 'Unknown account';
    return mask(account) === account ? `A/c ending ${account.slice(-4)}` : 'Protected account';
  };
  const from = (file: { id: string; originalFileName: string; uploadedAt: Date } | null, row?: number | null) =>
    file
      ? { sourceType: 'EVIDENCE', sourceId: file.id, sourceTitle: mask(file.originalFileName), recordedAt: file.uploadedAt.toISOString(), row: row ?? null }
      : undefined;
  const take = PER_SOURCE_LIMIT + 1; // One more than is shown tells whether there are more.
  const inside = window.from || window.to ? { gte: window.from, lt: window.to } : undefined;
  const files = { caseId, uploadedAt: inside };
  const records = { caseId, occurredAt: inside };
  const entries = { caseId, kind: { in: ['FINDING', 'DECISION', 'NOTE'] as Array<'FINDING' | 'DECISION' | 'NOTE'> }, createdAt: inside };
  const [evidence, calls, transactions, journal] = await Promise.all([
    db.evidenceFile.findMany({ where: files, orderBy: { uploadedAt: 'desc' }, take }),
    db.callRecord.findMany({
      where: records,
      orderBy: { occurredAt: 'desc' },
      take,
      include: { callerPhone: true, calleePhone: true, sourceEvidence: source },
    }),
    db.transaction.findMany({
      where: records,
      orderBy: { occurredAt: 'desc' },
      take,
      include: { fromAccount: true, toAccount: true, sourceEvidence: source },
    }),
    db.caseJournalEntry.findMany({ where: entries, orderBy: { createdAt: 'desc' }, take }),
  ]);

  const cut: TimelineCut[] = [];
  const shown = async <T>(kind: TimelineCut['kind'], rows: T[], at: (row: T) => Date, count: () => Promise<number>): Promise<T[]> => {
    if (rows.length <= PER_SOURCE_LIMIT) return rows;
    const kept = rows.slice(0, PER_SOURCE_LIMIT);
    cut.push({ kind, shown: kept.length, total: await count(), from: at(kept.at(-1)!).toISOString() });
    return kept;
  };
  const shownFiles = await shown('file', evidence, (f) => f.uploadedAt, () => db.evidenceFile.count({ where: files }));
  const shownCalls = await shown('call', calls, (c) => c.occurredAt, () => db.callRecord.count({ where: records }));
  const shownTransfers = await shown('transfer', transactions, (t) => t.occurredAt, () => db.transaction.count({ where: records }));
  const shownEntries = await shown('journal', journal, (j) => j.createdAt, () => db.caseJournalEntry.count({ where: entries }));

  const events: CaseEvent[] = [
    ...shownFiles.map((f): CaseEvent => ({
      id: `evidence-${f.id}`,
      caseId,
      type: 'evidence_upload',
      title: `${ADDED[kindOf(f)]}: ${mask(f.originalFileName)}`,
      timestamp: f.uploadedAt.toISOString(),
      provenance: from(f),
    })),
    ...shownCalls.map((c): CaseEvent => {
      const what = callWords(c.callType);
      return {
        id: `call-${c.id}`,
        caseId,
        type: c.callType.startsWith('SMS') ? 'message' : 'call',
        title: `${mask(c.callerPhone.number)} to ${mask(c.calleePhone.number)}`,
        summary: c.durationSeconds === null || c.callType.startsWith('SMS') ? what : `${what}, ${c.durationSeconds} seconds`,
        timestamp: c.occurredAt.toISOString(),
        provenance: from(c.sourceEvidence, c.sourceRow),
      };
    }),
    ...shownTransfers.map((t): CaseEvent => {
      const other = t.toAccount ? lastFour(t.toAccount.accountNumber) : mask(t.counterpartyRaw ?? 'Unknown party');
      return {
        id: `transaction-${t.id}`,
        caseId,
        type: 'transaction',
        title: `${t.direction === 'CREDIT' ? 'Credit' : 'Debit'} of ${money(t.amount, t.currency)}`,
        summary: `${lastFour(t.fromAccount?.accountNumber)}, ${t.mode}, ${other}`,
        timestamp: t.occurredAt.toISOString(),
        ...(hasTimeOfDay(t.occurredAt) ? {} : { dateOnly: true }),
        provenance: from(t.sourceEvidence, t.sourceRow),
      };
    }),
    ...shownEntries.map((j): CaseEvent => ({
      id: `journal-${j.id}`,
      caseId,
      type: j.kind === 'DECISION' ? 'decision' : 'note',
      title: mask(j.summary),
      timestamp: j.createdAt.toISOString(),
    })),
  ];

  events.sort((a, b) => a.timestamp.localeCompare(b.timestamp));
  return { events, truncated: cut.length > 0, cut };
}
