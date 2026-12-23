/**
 * What an officer is shown of the comparison between a PDF's text and its pictures, and the values a
 * police form offers for a new case. Values in dispute are never offered: both readings are.
 */
import prisma from '../lib/db.js';
import type { CheckedValue, CheckStatus, NotCompared, PageCheck } from '../parsers/pdf/compare-readings.js';
import { certainMoment, type FirFieldName } from '../parsers/pdf/fir-critical.js';
import { isUnread } from './unread-pages.js';

/** Differences and single readings beyond this are counted, not listed. */
const MOST_LISTED = 100;

/** What a new case takes from the form, and what it needs. */
const DRAFT_FIELDS = [
  'firNumber', 'year', 'policeStation', 'district', 'registeredAt', 'receivedAt', 'occurredFrom', 'actsAndSections', 'informant', 'accusedParticulars',
] as const satisfies FirFieldName[];

export interface PlacedValue extends CheckedValue { page: number }

export interface DraftField {
  name: FirFieldName;
  status: CheckStatus;
  /** What both readings say, or the only one. Null when they differ or the picture is not clear. */
  value: string | null;
  file: string | null;
  picture: string | null;
  page: number;
  /** For a full date and time: as a form field takes it, in Indian time. */
  localTime?: string;
  uncertain?: true;
  unclear?: true;
}

export interface FirDraft {
  fields: DraftField[];
  /** Fields the form should have and in which nothing could be read, and "narrative" without an account. */
  missing: string[];
  /** Pages nobody could read: what is missing may stand there. */
  unread: number[];
  narrative: string | null;
}

export interface TextCheck {
  pages: Array<{ page: number; notCompared: NotCompared | null; turned?: number }>;
  same: number;
  different: PlacedValue[];
  /** Read in one of the two only, on pages where both were looked at. */
  oneOnly: PlacedValue[];
  notListed: number;
  fir: FirDraft | null;
}

function draftOf(values: PlacedValue[], narrative: string | null, unread: number[]): FirDraft {
  const fields = values.flatMap(({ field, status, file, picture, page, uncertain, unclear }): DraftField[] => {
    if (!field) return [];
    const value = status === 'different' || unclear ? null : file ?? picture;
    const moment = value && !uncertain ? certainMoment(value) : null;
    return [{
      name: field, status, value, file, picture, page,
      ...(moment?.hasTime && { localTime: moment.iso }), ...(uncertain && { uncertain }), ...(unclear && { unclear }),
    }];
  });
  const found = new Set(fields.map((field) => field.name));
  return { fields, missing: [...DRAFT_FIELDS.filter((name) => !found.has(name)), ...(narrative ? [] : ['narrative'])], unread, narrative };
}

export interface CheckedPage { page: number; check: PageCheck }

/** Null: the file was never compared. It is another kind of file, or was read before this was done. */
export async function readTextCheck(evidenceFileId: string): Promise<TextCheck | null> {
  const rows = await prisma.evidencePage.findMany({
    where: { evidenceFileId }, select: { page: true, textCheck: true }, orderBy: { page: 'asc' },
  });
  const checks = rows.flatMap(({ page, textCheck }) => (textCheck ? [{ page, check: textCheck as unknown as PageCheck }] : []));
  if (checks.length === 0) return null;
  if (!checks.some(({ check }) => check.isFir)) return textCheckOf(checks, null);
  const part = await prisma.caseNarrativeEmbedding.findFirst({ where: { evidenceFileId }, select: { recognizedFields: true } });
  return textCheckOf(checks, accountIn(part?.recognizedFields));
}

/** What the complainant said, out of the fields read from a form. */
export const accountIn = (fields: unknown): string | null => (fields as { contents?: { value?: string } } | null | undefined)?.contents?.value ?? null;

export function textCheckOf(checks: CheckedPage[], account: string | null): TextCheck {
  const values = checks.flatMap(({ page, check }) => check.values.map((value): PlacedValue => ({ ...value, page })));
  const different = values.filter((value) => value.status === 'different');
  const oneSided = new Set(checks.filter(({ check }) => check.notCompared).map(({ page }) => page));
  const oneOnly = values.filter((value) => (value.status === 'file_only' || value.status === 'picture_only') && !oneSided.has(value.page));

  const fir = checks.some(({ check }) => check.isFir) ? draftOf(values, account, checks.filter(({ check }) => isUnread(check.notCompared)).map(({ page }) => page)) : null;
  return {
    pages: checks.map(({ page, check }) => ({ page, notCompared: check.notCompared, ...(check.turned && { turned: check.turned }) })),
    same: checks.reduce((sum, { check }) => sum + check.same, 0) + values.filter((value) => value.status === 'same').length,
    different: different.slice(0, MOST_LISTED),
    oneOnly: oneOnly.slice(0, MOST_LISTED),
    notListed: Math.max(0, different.length - MOST_LISTED) + Math.max(0, oneOnly.length - MOST_LISTED),
    fir,
  };
}
