/** What a check in the table has to give. A new check is a new reader and one line in `check-table.ts`. */
import type { Prisma } from '../../generated/prisma/client.js';
import type { FindingPage } from '../../provenance/provenance.schemas.js';
import { mayOpen, SCAN_FIELDS } from '../scan-state.js';
import { WHAT_FIELDS } from '../what-file-is.js';
import type { CheckPlace, CheckState, FileCheck } from './checks.schemas.js';
import type { Answer } from './clashes.js';

export const CHECKED_FILE = {
  id: true, caseId: true, originalFileName: true, scanEngine: true, ledgerTxId: true, ledgerState: true, ledgerLastTriedAt: true, ...SCAN_FIELDS, ...WHAT_FIELDS,
} satisfies Prisma.EvidenceFileSelect;
export type CheckedFile = Prisma.EvidenceFileGetPayload<{ select: typeof CHECKED_FILE }>;

/** The results that rest on the file or on a file beside it in a result. Loaded once for all readers. */
export type OnFile = Pick<FindingPage, 'findings' | 'failedChecks'>;

/** One line of the list, before the files have their names. */
export type Entry = Omit<FileCheck, 'place'> & { place: CheckPlace };
export interface Said { checks: Entry[]; answers?: Answer[] }
export interface CheckReader {
  /** Reads what is stored. It starts no check and asks no model. */
  read: (file: CheckedFile, results: OnFile) => Promise<Said> | Said;
  /** What it answers about a file is also asked when a result of another file rests on it. */
  forOthers?: true;
}

export const isLocked = (file: CheckedFile) => !mayOpen(file);
const ENDED = ['COMPLETED', 'NEEDS_REVIEW', 'FAILED'];
/** The reading of the file is over, so what it did not leave behind will not come by itself. */
export const readingEnded = ({ processingStatus }: CheckedFile) => ENDED.includes(processingStatus);
export const iso = (date: Date | null | undefined) => date?.toISOString() ?? null;

type Rest = Partial<Pick<Entry, 'of' | 'at' | 'rule' | 'findingId'>> & { page?: number | null };
export function entry(file: Pick<CheckedFile, 'id'>, id: string, name: string, part: CheckPlace['part'], state: CheckState, says: string, { page = null, ...rest }: Rest = {}): Entry {
  return { id, name, of: null, state, says, at: null, rule: null, findingId: null, ...rest, place: { part, evidenceFileId: file.id, page } };
}
