/**
 * What an officer says a paper reads, beside what the reader made of it. Nothing here decides who is right: a
 * correction is put next to the two readings of the page, and the rules are worked out once more as if it held.
 */
import type { WordPlace } from '../evidence/source-place.js';
import type { PageCheck } from '../parsers/pdf/compare-readings.js';
import { atSamePlace, UNREADABLE } from '../parsers/pdf/placed-text.js';
import { typedValues } from '../parsers/pdf/typed-values.js';
import type { SourcePlace } from '../provenance/source-locator.js';
import { readTyped, sameName, type DocumentReading, type Field } from './document-reader.js';
import { decimalText, parseMoney } from './money.js';

/** The kind of a paper is not among them: it says what a sum means, not what is written. */
export const CORRECTABLE = ['total', 'invoiceId', 'revision', 'issuer', 'issuerTaxId', 'invoiceDate', 'currency', 'taxScope', 'rounding'] as const satisfies Field[];
export type CorrectableField = (typeof CORRECTABLE)[number];

export const COMPARISON_STATES = ['MATCHES', 'DOES_NOT_MATCH', 'NOT_COMPARED'] as const;
export type ComparisonState = (typeof COMPARISON_STATES)[number];
const CODES = {
  FOUND_THERE: ['MATCHES', 'The value stands where the reader took its own value from.'],
  BOTH_SAY_OTHERWISE: ['DOES_NOT_MATCH', 'The text of the file and the picture of the page both say something else there.'],
  NOT_THERE: ['DOES_NOT_MATCH', 'This value was not found at the place named.'],
  PAGE_NOT_READ: ['NOT_COMPARED', 'Nothing could be read on this page.'],
  NOTHING_READ_THERE: ['NOT_COMPARED', 'Nothing could be read at the place named.'],
  PICTURE_NOT_CLEAR: ['NOT_COMPARED', 'The picture is not clear there, so what was read from it is a guess.'],
  OTHER_PLACE: ['NOT_COMPARED', 'The value stands there, but the reader took its own value from another place or found none. It cannot be told by program which one is meant.'],
} as const satisfies Record<string, [ComparisonState, string]>;
export type ComparisonCode = keyof typeof CODES;

export interface PageComparison {
  state: ComparisonState;
  code: ComparisonCode;
  because: string;
  /** What the text of the file and the picture of the page say at the place, as far as each is known. */
  text: string | null;
  picture: string | null;
}

/** A page as it is stored. */
export interface StoredPage { page: number; width: number; height: number; rotation: number; words: WordPlace[]; textCheck: PageCheck | null }
export interface NamedPlace { page: number; rect: [number, number, number, number] | null }
export interface Correction { field: CorrectableField; value: string; place: NamedPlace }

const LONGEST_VALUE = 8;
const SHOWN = 200;

export const sameValue = (field: Field, a: string | null, b: string | null): boolean =>
  a !== null && b !== null && (field === 'issuer' ? sameName(a) === sameName(b) : a === b);

/** What the reader made of a field, in the form a correction has. */
export function readValue(reading: DocumentReading, field: CorrectableField): string | null {
  return field === 'total' ? (reading.total === null ? null : decimalText(reading.total)) : reading[field];
}

/** Whether these words, or some of them in a row, say the value. */
function says(words: string[], field: CorrectableField, value: string): boolean {
  for (let from = 0; from < words.length; from++) {
    for (let to = from + 1; to <= Math.min(words.length, from + LONGEST_VALUE); to++) {
      const part = words.slice(from, to).join(' ');
      if (sameValue(field, readTyped(field, part)?.value ?? null, value)) return true;
      // The currency often stands only in front of a sum.
      if (field === 'currency') {
        const sum = parseMoney(part);
        if (sum.ok && sum.currency === value) return true;
      }
    }
  }
  return false;
}

type Rect = NonNullable<NamedPlace['rect']>;
const meets = (a: Rect | null, b: Rect | null) => !a || !b || (Math.max(a[0], b[0]) < Math.min(a[2], b[2]) && Math.max(a[1], b[1]) < Math.min(a[3], b[3]));
const wordsAt = (words: WordPlace[], rect: Rect | null) => (rect ? atSamePlace(words, [{ text: '', x0: rect[0], top: rect[1], x1: rect[2], bottom: rect[3] }]) : words);

interface Look { words: string[]; text: string; picture: string | null; bothOtherwise: boolean; inEither: boolean; guess: boolean; looked: boolean }

/** What both readings of a page have at one place. */
function look({ words, textCheck }: StoredPage, rect: Rect | null, field: CorrectableField, value: string): Look {
  const here = wordsAt(words, rect).map(({ text }) => text).filter((text) => !text.includes(UNREADABLE));
  const text = here.join(' ');
  const apart = (textCheck?.values ?? []).filter((one) => one.status !== 'same' && one.rect && meets(one.rect, rect));
  const pictures = apart.flatMap(({ picture, unclear }) => (picture === null ? [] : [{ picture, unclear, same: says(picture.split(/\s+/), field, value) }]));
  const both = textCheck !== null && textCheck.notCompared === null;
  const inPicture = pictures.some(({ same, unclear }) => same && !unclear);
  // The picture is compared for dates, numbers and sums only, and only what differs is listed.
  const agreed = both && !textCheck.fromPicture && typedValues(text).length > 0 && apart.length === 0;
  return {
    words: here, text, picture: pictures[0]?.picture ?? (agreed || textCheck?.notCompared === 'no_text' ? text : null), looked: both,
    inEither: says(here, field, value) || inPicture, guess: !inPicture && pictures.some(({ same }) => same),
    bothOtherwise: agreed || (both && pictures.some(({ unclear }) => !unclear) && text !== ''),
  };
}

/** `own` are the places the reader took its value from; it may have found several, or none. */
export function compareWithPage(correction: Correction, page: StoredPage | null, own: Array<{ value: string | null; place: SourcePlace }>): PageComparison {
  const { field, value, place } = correction;
  const result = (code: ComparisonCode, { text, picture }: Partial<Look> = {}): PageComparison => ({
    state: CODES[code][0], code, because: CODES[code][1], text: text?.slice(0, SHOWN) || null, picture: picture?.slice(0, SHOWN) || null,
  });
  if (!page || (page.words.length === 0 && !page.textCheck?.values.length)) return result('PAGE_NOT_READ');

  const rectOf = (at: SourcePlace) => (at.kind === 'page' ? at.rect : null);
  const isNamed = (at: SourcePlace) => at.kind === 'page' && at.page === place.page && meets(at.rect, place.rect);
  const named = own.filter((one) => isNamed(one.place));
  // Where only the page is named, the place of the reader is the one to show.
  const shown = look(page, place.rect ?? (named[0] ? rectOf(named[0].place) : null), field, value);
  const seen: Partial<Look> = place.rect || named.length ? { ...shown, ...(page.textCheck?.notCompared === 'no_text' && { text: '' }) } : {};
  const there = look(page, place.rect, field, value);

  if (!there.inEither) {
    if (there.guess) return result('PICTURE_NOT_CLEAR', seen);
    if (there.words.length === 0 && there.picture === null && !there.looked) return result('NOTHING_READ_THERE');
    return result(shown.bothOtherwise ? 'BOTH_SAY_OTHERWISE' : 'NOT_THERE', seen);
  }
  // A large rectangle, or a page alone, holds many values. It matches only at every place the reader itself used.
  const atOwn = own.length > 0 && own.every((one) => isNamed(one.place) && look(page, rectOf(one.place), field, value).inEither);
  return result(atOwn ? 'FOUND_THERE' : 'OTHER_PLACE', seen);
}

/**
 * The reading as it would be if the corrections held. A page whose text and picture differ stays uncertain, unless
 * every difference on it is about a corrected value and one of the two says what the officer says.
 */
export function withCorrections(reading: DocumentReading, corrections: Correction[], pages: StoredPage[]): DocumentReading {
  const changed: DocumentReading = { ...reading, unknown: { ...reading.unknown }, pages: { ...reading.pages } };
  for (const { field, value } of corrections) {
    delete changed.unknown[field];
    if (field === 'total') changed.total = BigInt(value.replace('.', ''));
    else (changed as unknown as Record<string, string>)[field] = value;
  }
  const settled = (number: number) => {
    const check = pages.find(({ page }) => page === number)?.textCheck;
    const here = corrections.filter(({ place }) => place.page === number);
    return Boolean(check) && !check!.fromPicture && check!.values.filter(({ status }) => status !== 'same').every(({ file, picture, rect }) =>
      here.some(({ field, value, place }) => rect !== null && meets(rect, place.rect) && [file, picture].some((text) => text !== null && says(text.split(/\s+/), field, value))));
  };
  changed.pages.uncertain = reading.pages.uncertain.filter((number) => !settled(number));
  return changed;
}
