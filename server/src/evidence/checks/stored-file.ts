/** The checks of the stored file itself: scan, fingerprint, ledger, reading, and whether it is an FIR. */
import prisma from '../../lib/db.js';
import { hasTextReader, readerFor } from '../../inngest/pipelines/reader-for.js';
import { nameNote } from '../file-kinds.js';
import { ledgerStateOf } from '../../ledger/evidence-anchoring.service.js';
import { scanStateOf } from '../scan-state.js';
import { STAND_IN } from '../virus-scan.js';
import { whatFileIs } from '../what-file-is.js';
import { entry, iso, isLocked, readingEnded, type CheckReader } from './check-reader.js';
import type { CheckState } from './checks.schemas.js';
import type { Answer } from './clashes.js';

const none = { read: null, at: null, rule: null, results: [] };

export const virusScan: CheckReader = {
  forOthers: true,
  read(file) {
    const state = scanStateOf(file);
    const [says, text]: [CheckState, string] =
      state === 'QUARANTINED' ? ['PROBLEM', 'The virus scanner flagged this file. It is kept, but it is locked.']
      : state === 'PENDING_SCAN' ? ['NOT_FINISHED', 'The file has not been scanned yet.']
      : state === 'TOO_LARGE_FOR_SCANNER' ? ['NOT_POSSIBLE', 'The file is too large for the virus scanner, so it has not been scanned.']
      : state === 'SCAN_UNAVAILABLE' ? ['NOT_POSSIBLE', 'No virus scanner answered, so the file has not been scanned.']
      : state !== 'CLEAN' ? ['FAILED', 'The file could not be scanned.']
      : file.scanEngine === STAND_IN ? ['NOT_POSSIBLE', 'This server has no real virus scanner. A stand-in for tests answered.']
      : ['NO_PROBLEM_FOUND', 'The virus scanner found nothing.'];
    const answers: Answer[] = isLocked(file) ? [{
      ...none, id: `${file.id}:locked`, file: file.id, check: file.changedOutsideAt ? 'Changes made without the application' : 'Virus scan', question: 'MAY_BE_USED', about: file.id, says: 'LOCKED',
      text: 'The file is locked now, so nobody can look at the place the result rests on.', place: { part: 'FILE', evidenceFileId: file.id, page: null },
    }] : [];
    return { checks: [entry(file, 'virus-scan', 'Virus scan', 'FILE', says, text)], answers };
  },
};

/** Said only when there is something to say. Web pages and messaging apps save files under another ending, so it is a note. */
export const nameAndContent: CheckReader = {
  read(file) {
    const note = file.detectedMimeType && nameNote(file.originalFileName, file.detectedMimeType);
    return { checks: note ? [entry(file, 'name', 'Name and content', 'FILE', 'NO_PROBLEM_FOUND', note)] : [] };
  },
};

/**
 * The newer of two comparisons: one that an officer asked for, whose record is its entry in the audit log, and the
 * server's own round over all stored files. Only the officer's asks the ledger as well.
 */
async function lastComparison(id: string): Promise<{ at: Date; stored: string; ledger: string | null } | null> {
  const [row, round] = await Promise.all([
    prisma.auditLog.findFirst({
      where: { action: 'EVIDENCE_VERIFY', outcome: 'SUCCESS', resourceId: id, metadata: { path: ['stored'], string_contains: '' } }, orderBy: { createdAt: 'desc' }, select: { createdAt: true, metadata: true },
    }),
    prisma.storedFileCheck.findUnique({ where: { evidenceFileId: id }, select: { result: true, checkedAt: true } }),
  ]);
  const said = row?.metadata as { stored?: unknown; ledger?: unknown } | null | undefined;
  const ledger = row ? String(said?.ledger) : null;
  if (round && (!row || round.checkedAt > row.createdAt)) return { at: round.checkedAt, stored: round.result, ledger };
  return row && { at: row.createdAt, stored: String(said?.stored), ledger };
}

const STORED: Record<string, [CheckState, string]> = {
  MATCH: ['NO_PROBLEM_FOUND', 'The stored file is the same, byte for byte, as the one that was received.'],
  MISMATCH: ['PROBLEM', 'The stored file and the record of what was received no longer fit together.'],
  MISSING: ['PROBLEM', 'The stored file is missing.'],
};
const LEDGER: Record<string, [CheckState, string]> = {
  CONFLICT: ['PROBLEM', 'The ledger holds another fingerprint for this file.'],
  RECORDED: ['NO_PROBLEM_FOUND', 'The fingerprint of the file is recorded in the ledger.'],
  FAILED: ['FAILED', 'The ledger did not take the fingerprint of the file.'],
  PENDING: ['NOT_FINISHED', 'The fingerprint has not been recorded in the ledger yet.'],
};

export const fingerprint: CheckReader = {
  async read(file) {
    const last = await lastComparison(file.id);
    const at = iso(last?.at);
    const [state, text] = !last ? ['NOT_FINISHED', 'Nobody has compared the stored file with its fingerprint since it was received.'] as const
      : STORED[last.stored] ?? ['FAILED', 'The stored file could not be read for the comparison.'] as const;
    const otherInLedger = ledgerStateOf(file) === 'CONFLICT' || last?.ledger === 'MISMATCH';
    const [ledgerState, ledgerText] = LEDGER[otherInLedger ? 'CONFLICT' : ledgerStateOf(file)]!;
    const triedAt = iso(file.ledgerLastTriedAt);
    const place = { part: 'INTEGRITY', evidenceFileId: file.id, page: null } as const;
    const answers: Answer[] = [
      ...(last?.stored === 'MATCH' ? [{ ...none, id: `${file.id}:stored`, file: file.id, check: 'Stored file and its fingerprint', question: 'AS_RECEIVED' as const, about: file.id, says: 'SAME' as const, text, place, at }] : []),
      ...(otherInLedger ? [{ ...none, id: `${file.id}:ledger`, file: file.id, check: 'Fingerprint in the ledger', question: 'AS_RECEIVED' as const, about: file.id, says: 'OTHER' as const, text: ledgerText, place, at: triedAt ?? at }] : []),
    ];
    return {
      checks: [
        entry(file, 'fingerprint', 'Stored file and its fingerprint', 'INTEGRITY', state, text, { at }),
        entry(file, 'ledger', 'Fingerprint in the ledger', 'INTEGRITY', ledgerState, ledgerText, { at: triedAt }),
      ],
      answers,
    };
  },
};

const READING: Record<string, [CheckState, string]> = {
  COMPLETED: ['NO_PROBLEM_FOUND', 'The file was read to the end.'],
  FAILED: ['FAILED', 'The file could not be read.'],
  QUARANTINED: ['NOT_POSSIBLE', 'The file is locked, so it is not read.'],
  NEEDS_REVIEW: ['NEEDS_OFFICER', 'The file was read, but not everything in it is certain.'],
};
export const reading: CheckReader = {
  async read(file) {
    const reader = readerFor(file.detectedMimeType);
    const [state, text]: [CheckState, string] =
      !reader && file.processingStatus !== 'QUARANTINED' ? ['NOT_POSSIBLE', 'There is no reader for this kind of file.']
      : reader === 'table' && file.processingStatus === 'NEEDS_REVIEW' ? ['NEEDS_OFFICER', 'The rows of this table wait for an officer to look at them and import them.']
      : READING[file.processingStatus] ?? ['NOT_FINISHED', 'The file has not been read to the end yet.'];
    const last = readingEnded(file)
      ? await prisma.evidenceStageLog.findFirst({ where: { evidenceFileId: file.id, finishedAt: { not: null } }, orderBy: { finishedAt: 'desc' }, select: { finishedAt: true } }) : null;
    return { checks: [entry(file, 'reading', 'Reading of the file', 'STEPS', state, text, { at: iso(last?.finishedAt) })] };
  },
};

export const firCheck: CheckReader = {
  forOthers: true,
  read(file) {
    const what = whatFileIs(file);
    const place = { part: 'FILE', evidenceFileId: file.id, page: null } as const;
    const said = { ...none, file: file.id, check: 'Whether it is an FIR', about: file.id, place };
    const answers: Answer[] = [
      ...(what.kind !== 'EVIDENCE' ? [{ ...said, id: `${file.id}:fir`, question: 'MAY_BE_USED' as const, says: 'FIR' as const, text: what.note! }] : []),
      ...(what.question === 'NOT_RECOGNISED' ? [
        { ...said, id: `${file.id}:said`, question: 'IS_FIR' as const, says: 'YES' as const, check: 'What an officer said', text: 'It was put in the case as an FIR.' },
        { ...said, id: `${file.id}:form`, question: 'IS_FIR' as const, says: 'NO' as const, text: 'The printed form of an FIR was not found in its text.' },
      ] : []),
    ];
    // Tables and recordings are never the printed form, so nothing is asked about them.
    if (what.kind === 'EVIDENCE' && what.mayProve && !what.checked && !what.note) return { checks: [], answers };
    const notLookedAt = !file.firStanding && what.kind === 'EVIDENCE' && file.processingStatus !== 'FAILED' && readingEnded(file) && hasTextReader(file.detectedMimeType);
    const [state, text]: [CheckState, string] =
      notLookedAt ? ['NOT_FINISHED', 'Nothing has looked for the printed form of an FIR in this file yet.']
      : what.question === 'NOT_RECOGNISED' ? ['NEEDS_OFFICER', 'It was put in the case as an FIR, but the printed form of an FIR was not found in its text.']
      : what.question ? ['NEEDS_OFFICER', what.note!]
      : what.kind === 'FIR' ? ['NO_PROBLEM_FOUND', what.note!]
      : !what.mayProve ? ['NOT_FINISHED', what.note!]
      : file.firStanding === 'SAID_NOT_FIR' ? ['NO_PROBLEM_FOUND', 'An officer said that it is not an FIR, so it may be used as evidence.']
      : what.checked ? ['NO_PROBLEM_FOUND', 'The printed form of an FIR was not found in its text, so it may be used as evidence.']
      : ['NOT_POSSIBLE', what.note!];
    return { checks: [entry(file, 'fir', 'Whether it is an FIR', 'FILE', state, text)], answers };
  },
};
