/**
 * Compares what a PDF says about itself (its text) with what its pages show (their pictures, read
 * separately). Both readings are kept as they are. A difference does not say which one is right.
 */
import { isFirForm, textOf } from './fir-form.js';
import { FIR_FIELDS, firFields, onlyBracketsMisread, sectionsIn, sectionsMisread, type FirFieldName, type FormField } from './fir-critical.js';
import { PlacedText, UNREADABLE, atSamePlace, rectOf, type Reading, type Rect, type ReadWord } from './placed-text.js';
import { canonical, says, typedValues, type FieldKind, type ValueKind } from './typed-values.js';

/**
 * Why there are not two readings. "no_text": the file holds no text on that page. "not_read": nothing at all is known
 * of the page. "unreadable": there is something on the picture, but nobody could make it out.
 */
export type NotCompared = 'time' | 'failed' | 'no_reader' | 'no_text' | 'not_read' | 'unreadable';

export interface ReadPage {
  page: number;
  file: Reading;
  picture: Reading | null;
  /** The two put together by the service: the letters the file names, and those of the picture where it names none. */
  mended?: Reading;
  notCompared: NotCompared | null;
  /** Words on this page were read from its picture, all of them or some. */
  fromPicture?: boolean;
  /** Degrees by which the picture was turned to be read. */
  turned?: number;
}

export type CheckStatus = 'same' | 'different' | 'file_only' | 'picture_only' | 'not_compared';

export interface CheckedValue {
  kind: FieldKind;
  /** The field of the police form, or the label printed in front of a number. */
  field?: FirFieldName;
  label?: string;
  status: CheckStatus;
  file: string | null;
  picture: string | null;
  rect: Rect | null;
  /** The picture could be read only badly here, or gives what cannot be, so its reading is a guess. It is not offered as a value. */
  unclear?: true;
  uncertain?: true;
}

export interface PageCheck {
  notCompared: NotCompared | null;
  /** Words of the page come from its picture, so a misread one can be among them. */
  fromPicture?: true;
  turned?: number;
  isFir?: true;
  /** Values that both readings give alike; only the fields of the form are listed among `values`. */
  same: number;
  values: CheckedValue[];
}

/** Below this the picture reader is guessing: a blurred stamp must not count as a contradiction. */
const CLEAR = 0.6;

const wordsText = (words: ReadWord[]) => words.map((word) => word.text).join(' ');
const isClear = (words: ReadWord[]) => words.every((word) => (word.confidence ?? 1) >= CLEAR);
/** With no other reading to hold against it: a number in it, or the words taken together, may not be a guess. */
const isGuess = (words: ReadWord[]) =>
  words.reduce((sum, word) => sum + (word.confidence ?? 1), 0) < CLEAR * words.length || !isClear(words.filter((word) => /\p{Nd}/u.test(word.text)));

type Outcome = Pick<CheckedValue, 'status' | 'file' | 'picture' | 'unclear'>;

const differ = (file: string, picture: string, clear: boolean): Outcome =>
  clear ? { status: 'different', file, picture } : { status: 'file_only', file, picture, unclear: true };

/** The value of the wanted kind in a text, or the text itself. */
const shown = (text: string, kind: ValueKind) => typedValues(text).find((value) => value.kind === kind)?.value ?? text;

interface Found { kind: ValueKind; label?: string; value: string; words: ReadWord[] }

const valuesOf = (placed: PlacedText): Found[] =>
  typedValues(placed.text)
    .filter(({ value }) => !value.includes(UNREADABLE))
    .map(({ kind, label, value, start, end }) => ({ kind, value, words: placed.wordsIn([[start, end]]), ...(label && { label }) }));

/** Numbers, dates and sums wherever they stand on the page. */
function compareValues(file: PlacedText, picture: PlacedText): CheckedValue[] {
  const looked = new Set<ReadWord>();
  const result: CheckedValue[] = [];
  const add = (found: Found, outcome: Outcome) =>
    result.push({ kind: found.kind, ...(found.label && { label: found.label }), ...outcome, rect: rectOf(found.words) });

  for (const found of valuesOf(file)) {
    const there = atSamePlace(picture.words, found.words);
    there.forEach((word) => looked.add(word));
    const text = wordsText(there);
    if (!text) add(found, { status: 'file_only', file: found.value, picture: null });
    else if (says(text, found.kind, found.value)) add(found, { status: 'same', file: found.value, picture: found.value });
    else add(found, differ(found.value, shown(text, found.kind), isClear(there)));
  }
  for (const found of valuesOf(picture)) {
    if (found.words.some((word) => looked.has(word))) continue;
    const there = atSamePlace(file.words, found.words);
    const text = wordsText(there);
    if (!text || text.includes(UNREADABLE)) add(found, { status: 'picture_only', file: null, picture: found.value });
    else if (says(text, found.kind, found.value)) add(found, { status: 'same', file: found.value, picture: found.value });
    else if (isClear(found.words)) add(found, { status: 'different', file: text, picture: found.value });
  }
  return pairUp(result);
}

/** A text layer that sits a little beside its picture gives each value once on both sides. */
function pairUp(values: CheckedValue[]): CheckedValue[] {
  const alone = values.filter((value) => value.status === 'picture_only');
  const dropped = new Set<CheckedValue>();
  for (const value of values) {
    if (value.status !== 'file_only' || value.unclear) continue;
    const twin = alone.find((other) => !dropped.has(other) && other.kind === value.kind
      && canonical(other.kind, other.picture!) === canonical(value.kind, value.file!));
    if (!twin) continue;
    dropped.add(twin);
    Object.assign(value, { status: 'same', picture: twin.picture });
  }
  return values.filter((value) => !dropped.has(value));
}

interface PlacedPages { page: ReadPage; file: PlacedText; picture: PlacedText; mended: PlacedText }

function compareField(name: FirFieldName, file: FormField | undefined, picture: FormField | undefined, mended: FormField | undefined, pages: Map<number, PlacedPages>): Outcome {
  const kind = FIR_FIELDS[name];
  const at = pages.get((file ?? mended ?? picture)!.page)!;
  // Commas and spaces do not count, but a bracket makes another section.
  const sameSections = (a: string, b: string) => name !== 'actsAndSections' || sectionsIn(a) === sectionsIn(b);
  const agree = (a: string, b: string) => says(b, kind, a) && sameSections(a, b);
  const apart = (a: string, b: string, words: ReadWord[]): Outcome => {
    if (name !== 'actsAndSections' || !sectionsMisread(b)) return differ(a, b, isClear(words));
    // No section looks like that. Where the same digits stand there, the file's own number is the only reading there is.
    return onlyBracketsMisread(a, b) ? { status: 'file_only', file: a, picture: b } : differ(a, b, false);
  };
  if (file && picture && canonical(kind, file.value) === canonical(kind, picture.value) && sameSections(file.value, picture.value)) {
    return { status: 'same', file: file.value, picture: picture.value };
  }
  if (file) {
    // The label can be misread in the picture although the value beside it is not.
    const there = atSamePlace(at.picture.words, file.words);
    if (there.length > 0 && agree(file.value, wordsText(there))) return { status: 'same', file: file.value, picture: file.value };
    const seen = picture ? picture.words : there;
    const text = picture?.value ?? wordsText(there);
    if (text) return apart(file.value, text, seen);
    return { status: at.page.picture ? 'file_only' : 'not_compared', file: file.value, picture: null };
  }
  if (mended) {
    // The file names some letters of it at most. Where it does, as in the number of a section, it can contradict the picture.
    const there = atSamePlace(at.picture.words, mended.words);
    const seen = picture?.value ?? wordsText(there);
    const named = atSamePlace(at.file.words, mended.words).some((word) => !word.text.includes(UNREADABLE));
    if (named && seen && !agree(mended.value, seen)) return apart(mended.value, seen, picture?.words ?? there);
    if (!picture) return { status: 'picture_only', file: null, picture: mended.value };
  }
  const there = atSamePlace(at.file.words, picture!.words);
  const text = wordsText(there);
  if (!text || text.includes(UNREADABLE)) return { status: 'picture_only', file: null, picture: picture!.value, ...(isGuess(picture!.words) && { unclear: true }) };
  if (agree(picture!.value, text)) return { status: 'same', file: picture!.value, picture: picture!.value };
  return apart(text, picture!.value, picture!.words);
}

/** One result for each page, in their order. */
export function compareReadings(pages: ReadPage[]): PageCheck[] {
  const placed = new Map(pages.map((page) => [page.page, {
    page, file: new PlacedText(page.file.words), picture: new PlacedText(page.picture?.words ?? []), mended: new PlacedText(page.mended?.words ?? []),
  }]));
  const checks = new Map(pages.map((page): [number, PageCheck] => [page.page, { notCompared: page.notCompared, ...(page.fromPicture && { fromPicture: true as const }), ...(page.turned && { turned: page.turned }), same: 0, values: [] }]));

  const both = [...placed.values()];
  const isFir = isFirForm(textOf(both.map((p) => p.file))) || isFirForm(textOf(both.map((p) => p.picture)));
  if (isFir) {
    const read = (side: 'file' | 'picture' | 'mended') => new Map(
      firFields(both.map((p) => ({ page: p.page.page, placed: p[side], tables: p.page[side]?.tables ?? [] }))).map((field) => [field.name, field]));
    const inFile = read('file'), inPicture = read('picture'), inBoth = read('mended');
    for (const name of Object.keys(FIR_FIELDS) as FirFieldName[]) {
      const file = inFile.get(name), picture = inPicture.get(name), mended = inBoth.get(name);
      const one = file ?? mended ?? picture;
      if (!one) continue;
      const outcome = compareField(name, file, picture, mended, placed);
      const misread = name === 'actsAndSections' && outcome.status === 'picture_only' && sectionsMisread(outcome.picture!);
      checks.get(one.page)!.values.push({
        kind: FIR_FIELDS[name], field: name, ...outcome, ...(misread && { unclear: true as const }), rect: one.rect,
        ...((file?.uncertain || picture?.uncertain || mended?.uncertain) && { uncertain: true as const }),
      });
    }
    checks.forEach((check) => { check.isFir = true; });
  }

  for (const { page, file, picture } of both) {
    if (page.notCompared || !page.picture) continue;
    const check = checks.get(page.page)!;
    const told = check.values.flatMap((value) => [value.file, value.picture]).filter((value): value is string => value !== null);
    for (const value of compareValues(file, picture)) {
      if (value.status === 'same') check.same += 1;
      // A field of the form says it already.
      else if (![value.file, value.picture].every((part) => part === null || told.some((text) => text.includes(part)))) check.values.push(value);
    }
  }
  return [...checks.values()];
}
