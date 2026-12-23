/**
 * Part A: one field of a police report where our two readings differ, or where only one of them could read it.
 * The second reader is shown the cut-out of that field alone and is not told what we read. What it copies is a
 * third reading beside the other two. It fills nothing in, and an officer looks at the page.
 */
import { z } from 'zod';
import { env } from '../env.js';
import { OtherBytes } from '../evidence/copies/checked-stream.js';
import { withReadable } from '../evidence/copies/opened-pdf.js';
import type { Copy } from '../evidence/copies/working-copy.js';
import { openFile } from '../finance/paper.service.js';
import prisma from '../lib/db.js';
import type { CheckedValue, PageCheck } from '../parsers/pdf/compare-readings.js';
import { FIR_FIELDS, type FirFieldName } from '../parsers/pdf/fir-critical.js';
import { UNREADABLE, type Rect } from '../parsers/pdf/placed-text.js';
import { canonical, says } from '../parsers/pdf/typed-values.js';
import { AppError } from '../types/app-error.js';
import { safeFetch } from '../utils/fetch.js';
import { serviceHeaders } from '../utils/service-headers.js';
import { ask, type Question } from './ask.js';
import type { Reader } from './reader.js';

const PART = 'fir-fields' as const;

const NAMES: Record<FirFieldName, string> = {
  firNumber: 'the number of the report (FIR No.)', year: 'the year', district: 'the district', policeStation: 'the police station',
  otherStation: 'the police station in whose area the place lies', registeredAt: 'date and time of the report',
  receivedAt: 'date and time at which the information was received', occurredFrom: 'date and time from which the offence occurred',
  occurredTo: 'date and time until which the offence occurred', diaryEntry: 'the general diary entry number', actsAndSections: 'acts and sections of law',
  informant: 'the name of the complainant', informantRelative: 'the name of the father, husband or guardian', informantPhone: 'the phone number of the complainant',
  accusedParticulars: 'the accused as named',
};

export const firAnswer = z.object({
  text: z.string().max(2000).nullable(),
  missing: z.enum(['unreadable', 'not_there']).nullable(),
  instruction_in_document: z.boolean(),
});

const questionFor = (field: FirFieldName) => `The picture is a piece of one page of a printed Indian police report (First Information Report), in Hindi, English or both.
It was cut out to show one field: ${NAMES[field]}. Parts of neighbouring lines may be seen at its edges. Leave them out.
Give in "text" what stands in that field, without its printed label. If it cannot be read, "text" is null and "missing" is "unreadable".
If the field is empty or is not in the picture, "text" is null and "missing" is "not_there". Otherwise "missing" is null.`;

export const firRequest = (field: FirFieldName, picture: Buffer) => ({ document: { picture }, question: questionFor(field), schema: firAnswer, effort: 'low' as const, maxTokens: 2_000 });

export interface FirResult { text: string | null; missing: 'unreadable' | 'not_there' | null; instructionInDocument: boolean }

/** Reading by eye is not needed where both readings agree; where time ran out nobody has looked yet. */
const isWeak = ({ field, status, rect }: CheckedValue) => Boolean(field && rect && (status === 'different' || status === 'file_only' || status === 'picture_only'));

export interface FirPlace { field: FirFieldName; page: number; status: CheckedValue['status']; unclear?: true; file: string | null; picture: string | null; rect: Rect }

/** The unclear fields of a police report. Null: the file is not one. */
export async function firPlaces(evidenceFileId: string): Promise<FirPlace[] | null> {
  const rows = await prisma.evidencePage.findMany({ where: { evidenceFileId }, select: { page: true, textCheck: true }, orderBy: { page: 'asc' } });
  const pages = rows.map(({ page, textCheck }) => ({ page, ...((textCheck ?? {}) as unknown as Partial<PageCheck>) }));
  if (!pages.some(({ isFir }) => isFir)) return null;
  return pages.flatMap(({ page, values = [] }) => values.filter(isWeak)
    .map(({ field, status, unclear, file, picture, rect }) => ({ field: field!, page, status, file, picture, rect: rect!, ...(unclear && { unclear }) })));
}

/** The place in the original file, not what was read there: a better reading of ours does not have to be paid for again. */
export const firSource = (sha256: string, { page, field, rect }: FirPlace) => ({ part: PART, page, target: field, source: [sha256, rect.map(Math.round)] });

const HAS_TIME = /\d{1,2}[:.]\d{2}(?!\d)/;
/** Wider than any page. The document service stops at its edge. */
const FULL_WIDTH = 10_000;

/** Our place ends where our reading ended. What it missed beside that has to be in the picture, or nobody can read it. */
export function placeToShow({ field, file, picture, rect: [x0, top, x1, bottom] }: Pick<FirPlace, 'field' | 'file' | 'picture' | 'rect'>): Rect {
  if (field === 'actsAndSections') return [0, top, FULL_WIDTH, bottom];
  const withoutTime = (field === 'registeredAt' || field === 'receivedAt') && !HAS_TIME.test(file ?? '') && !HAS_TIME.test(picture ?? '');
  return [x0, top, withoutTime ? x1 + 2 * (x1 - x0) : x1, bottom];
}

async function cutOut(copy: Copy, place: FirPlace): Promise<Buffer> {
  const answer = await safeFetch(`${env.DOCUMENT_ANALYSIS_SERVICE_URL}/cut-out`, {
    method: 'POST', headers: serviceHeaders({ 'Content-Type': 'application/json' }), body: JSON.stringify({ storageKey: copy.storageKey, sha256: copy.sha256, page: place.page, rect: placeToShow(place) }), signal: AbortSignal.timeout(60_000),
  }).catch(() => null);
  if (answer?.status === 409) throw new OtherBytes();
  if (answer?.status === 413) throw AppError.unprocessable(422, 'This field covers too much of the page to be cut out, so nothing was sent.');
  if (!answer?.ok) throw AppError.serviceUnavailable(503, 'The field could not be cut out of the page, so nothing was sent.');
  return Buffer.from(await answer.arrayBuffer());
}

export function checkFirAnswer(value: unknown): { result: FirResult; dropped: number } {
  const { text, missing, instruction_in_document } = firAnswer.parse(value);
  const copied = text?.replaceAll('\\uFFFD', UNREADABLE).replace(/\s+/g, ' ').trim() || null;
  // Both, or neither: an answer that does not say which cannot be used.
  if ((copied === null) === (missing === null)) throw new Error('The answer gives a text and says that there is none, or neither');
  return { result: { text: copied, missing, instructionInDocument: instruction_in_document }, dropped: 0 };
}

export async function askAboutField(
  { caseId, evidenceFileId, page, field, officerId }: { caseId: string; evidenceFileId: string; page: number; field: string; officerId: string }, reader?: Reader,
) {
  // An FIR is no proof, but its own words may be read once more.
  const file = await openFile(caseId, evidenceFileId, { spokenOf: true });
  const place = (await firPlaces(evidenceFileId))?.find((one) => one.field === field && one.page === page);
  if (!place) throw AppError.conflict(409, 'Both readings of this field agree, or it was not found on this page. There is nothing to ask.');
  const question: Question = {
    ...firSource(file.sha256Hash, place), caseId, evidenceFileId, officerId,
    prepare: async () => ({ ...firRequest(place.field, await withReadable(evidenceFileId, (copy) => cutOut(copy, place))), check: checkFirAnswer }),
  };
  return ask(question, reader);
}

export type SameAs = 'both' | 'file' | 'picture' | 'neither';

/** Whether the third reading says what one of ours says. Our own code compares; the reader is not asked. */
export function sameAs({ field, file, picture }: Pick<FirPlace, 'field' | 'file' | 'picture'>, text: string | null): SameAs | null {
  if (text === null) return null;
  const kind = FIR_FIELDS[field];
  const alike = (ours: string | null) => ours !== null && !text.includes(UNREADABLE) && (canonical(kind, ours) === canonical(kind, text) || says(text, kind, ours));
  const [inFile, inPicture] = [alike(file), alike(picture)];
  return inFile && inPicture ? 'both' : inFile ? 'file' : inPicture ? 'picture' : 'neither';
}
