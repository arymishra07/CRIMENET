/**
 * What a file is in its case, and whether it may be used as proof. An FIR is the complaint that starts a case: what
 * it says has to be proved and cannot prove itself. Decided here only, by fixed rules; the browser is told the answer.
 */
import type { EvidenceSourceType, FirStanding, Prisma } from '../generated/prisma/client.js';
import { readerFor } from '../inngest/pipelines/reader-for.js';

export type FileKind = 'FIR' | 'FIR_SUSPECTED' | 'EVIDENCE';
/** What an officer has to say about a file, if anything. */
export type FirQuestion = 'LOOKS_LIKE_FIR' | 'NOT_RECOGNISED' | 'NOT_CHECKED' | 'NOT_ASKED';

export interface KnownFile { sourceType?: EvidenceSourceType | null; firStanding?: FirStanding | null }
export interface JudgedFile extends KnownFile { detectedMimeType: string; processingStatus: string }
/** What to select for the functions below. */
export const KIND_FIELDS = { sourceType: true, firStanding: true } as const;
export const WHAT_FIELDS = { ...KIND_FIELDS, detectedMimeType: true, processingStatus: true } as const;

export interface WhatFile {
  kind: FileKind;
  /** False: nothing has looked through its text for an FIR. That is not the same as "not an FIR". */
  checked: boolean;
  mayProve: boolean;
  question: FirQuestion | null;
  /** One sentence for the officer: why the file is no proof, or that it was not checked. */
  note: string | null;
}

export function kindOf({ sourceType, firStanding }: KnownFile): FileKind {
  if (sourceType === 'FIR') return 'FIR';
  return firStanding === 'FORM' ? 'FIR_SUSPECTED' : 'EVIDENCE';
}

/** `kindOf` as a condition for the database. An empty field needs its own part, or the row would be left out. */
export const FIR_FILES = { OR: [{ sourceType: 'FIR' }, { firStanding: 'FORM' }] } satisfies Prisma.EvidenceFileWhereInput;
export const EVIDENCE_FILES = {
  AND: [{ OR: [{ sourceType: null }, { sourceType: { not: 'FIR' } }] }, { OR: [{ firStanding: null }, { firStanding: { not: 'FORM' } }] }],
} satisfies Prisma.EvidenceFileWhereInput;

/** An officer called these pictures of something, and not of a page. */
const PHOTOGRAPHS: Array<EvidenceSourceType | null | undefined> = ['PHOTO', 'SURVEILLANCE', 'SOCIAL_MEDIA'];
const READING_ENDED = ['COMPLETED', 'NEEDS_REVIEW', 'FAILED'];

const PAPERS = [
  'application/pdf', 'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/rtf', 'application/vnd.oasis.opendocument.text',
];
/**
 * Files an officer has to answer for: a typed complaint is an FIR too, and only a person can tell. A picture is one of
 * them when it was given as a paper. Any other picture may be of a street, and that is not asked about.
 */
const isPaper = ({ sourceType, detectedMimeType }: JudgedFile): boolean =>
  PAPERS.includes(detectedMimeType) || (readerFor(detectedMimeType) === 'image' && Boolean(sourceType) && !PHOTOGRAPHS.includes(sourceType));

/**
 * Whether a file that nothing could look through has to wait. Papers do: one of them may be an FIR. A photograph has
 * no text to find, so a picture without a kind waits only until somebody has looked for text, and one that was given
 * as a paper until text was found. Tables and recordings are never the printed form.
 */
function hasToWait({ sourceType, firStanding, detectedMimeType, processingStatus }: JudgedFile): boolean {
  // The reader has its turn, also when an officer has already said that this is no FIR.
  const known = firStanding === 'SAID_NOT_FIR' && !READING_ENDED.includes(processingStatus) ? null : firStanding;
  if (known && known !== 'NO_TEXT') return false;
  const reader = readerFor(detectedMimeType);
  if (reader === 'document') return true;
  if (reader !== 'image' || PHOTOGRAPHS.includes(sourceType)) return false;
  return !known || Boolean(sourceType);
}

export function whatFileIs(file: JudgedFile): WhatFile {
  const { firStanding } = file;
  const kind = kindOf(file);
  const waits = kind === 'EVIDENCE' && hasToWait(file);
  const checked = Boolean(firStanding && firStanding !== 'NO_TEXT') && !waits;
  if (kind === 'FIR') {
    const which = firStanding === 'SAID_OTHER_MATTER' ? 'an FIR of another matter' : 'an FIR';
    return {
      kind, checked, mayProve: false, question: firStanding === 'NOT_FORM' ? 'NOT_RECOGNISED' : null,
      note: `This file is ${which}: it says what has to be proved, so it cannot be used as proof.`,
    };
  }
  if (kind === 'FIR_SUSPECTED') {
    return {
      kind, checked, mayProve: false, question: 'LOOKS_LIKE_FIR',
      note: 'This file looks like an FIR, so it cannot be used as proof until an officer has decided what it is.',
    };
  }
  if (waits) {
    const ended = READING_ENDED.includes(file.processingStatus);
    return {
      kind, checked, mayProve: false, question: ended ? 'NOT_CHECKED' : null,
      note: ended
        ? 'This file could not be checked for being an FIR, because its text could not be read, so it cannot be used as proof until an officer has said what it is.'
        : 'This file has not been checked for being an FIR yet, so it cannot be used as proof until it has been read.',
    };
  }
  if (firStanding === 'NOT_FORM' && isPaper(file)) {
    return { kind, checked, mayProve: false, question: 'NOT_ASKED', note: 'Nobody has said yet whether this file is an FIR, so it cannot be used as proof until an officer has.' };
  }
  const isPicture = !checked && readerFor(file.detectedMimeType) === 'image';
  return { kind, checked, mayProve: true, question: null, note: isPicture ? 'This picture was not checked for being an FIR: no text has been read in it.' : null };
}

/** For the list of files, the export and the assistant. */
export const FIR_LABEL = 'FIR (what the complaint says)';
export const NOT_SETTLED = 'Not proof yet (it is not settled whether this is an FIR)';
export function firLabelOf(file: KnownFile): string | null {
  const kind = kindOf(file);
  if (kind === 'FIR_SUSPECTED') return 'Looks like an FIR (no officer has decided yet)';
  if (kind === 'EVIDENCE') return null;
  return file.firStanding === 'SAID_OTHER_MATTER' ? 'FIR of another matter (what that complaint says)' : FIR_LABEL;
}
/** The same for the assistant, which also has to know what may not be used as proof yet. */
export const proofLabelOf = (file: JudgedFile): string | null => firLabelOf(file) ?? (whatFileIs(file).mayProve ? null : NOT_SETTLED);
