/**
 * The fields of the printed First Information Report that a case depends on, each with its place, read
 * from one reading of the pages. Nothing is completed or corrected: a date that is masked or cannot exist
 * is kept as written and marked, and a section is given only as the form prints it.
 */
import type { PageText } from '../types.js';
import { RECEIVED, between, captured, readFormFields } from './fir-form.js';
import { PlacedText, UNREADABLE, rectOf, type Reading, type Rect, type ReadWord } from './placed-text.js';
import { canonical, momentIn, plainDigits, typedValues, type FieldKind } from './typed-values.js';

export const FIR_FIELDS = {
  firNumber: 'number',
  year: 'number',
  district: 'text',
  policeStation: 'text',
  /** The station whose area the place lies in, when it is not the one that wrote the report. */
  otherStation: 'text',
  registeredAt: 'moment',
  receivedAt: 'moment',
  occurredFrom: 'moment',
  occurredTo: 'moment',
  diaryEntry: 'number',
  actsAndSections: 'text',
  informant: 'text',
  informantRelative: 'text',
  informantPhone: 'phone',
  accusedParticulars: 'text',
} as const satisfies Record<string, FieldKind>;

export type FirFieldName = keyof typeof FIR_FIELDS;

export interface FormField {
  name: FirFieldName;
  value: string;
  page: number;
  words: ReadWord[];
  rect: Rect | null;
  /** The form itself leaves it open, or it cannot be a date. */
  uncertain?: true;
}

export interface PlacedPage { page: number; placed: PlacedText; tables: Reading['tables'] }

const OPEN = /लगभग|करीब|अज्ञात|\babout\b|\bapprox|\baround\b|\bunknown\b/i;

/** The sections in an entry of acts: "303(2)". A bracket is part of it, since 303(2) and 3032 are not the same. */
export const sectionsIn = (acts: string): string => (plainDigits(acts).match(/\d+[A-Z]{0,2}(?:\s?\(\w{1,3}\))*/gi) ?? []).join(' ').replace(/ \(/g, '(').toUpperCase();

/** A reader that takes a bracket for a digit makes 303(2) into 3032) or 30312). No section has four digits; a year has. */
export function sectionsMisread(acts: string): boolean {
  const text = plainDigits(acts);
  return text.split('(').length !== text.split(')').length || /(?<!\d)(?!(?:18|19|20)\d\d(?!\d))\d{4,}/.test(text);
}

/** Whether what the picture seems to show is these sections with nothing wrong but brackets: 303(2) as 3032), 30312) or 303(2. */
export function onlyBracketsMisread(acts: string, seen: string): boolean {
  const sections = sectionsIn(acts).split(' ').filter(Boolean);
  if (sections.length === 0 || !sectionsMisread(seen)) return false;
  const pattern = sections.map((section) => section.replace(/[()]/g, () => '[^0-9]?[0-9]?')).join(String.raw`(?![0-9])[\s\S]*?(?<![0-9])`);
  return new RegExp(`(?<![0-9])${pattern}(?![0-9])`, 'i').test(plainDigits(seen).replace(/[ \t]/g, ''));
}

/** "05/02/2025 18:30" as year, month, day, hour, minute. Null when it is masked, incomplete or impossible. */
export function certainMoment(value: string): { iso: string; hasTime: boolean } | null {
  const match = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})(?: (\d{1,2}):(\d{2})(?::\d{2})?)?$/.exec(plainDigits(value));
  if (!match) return null;
  const [day, month, year, hour, minute] = match.slice(1).map((part) => (part === undefined ? 0 : Number(part))) as [number, number, number, number, number];
  const date = new Date(Date.UTC(year, month - 1, day, hour, minute));
  if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return { iso: date.toISOString().slice(0, 16), hasTime: match[4] !== undefined };
}

export function firFields(pages: PlacedPage[]): FormField[] {
  const starts: number[] = [];
  let text = '';
  for (const { placed } of pages) {
    if (starts.length > 0) text += '\n\n';
    starts.push(text.length);
    text += placed.text;
  }
  const asPages: PageText[] = pages.map(({ page, placed, tables }) => ({ pageNumber: page, totalPages: pages.length, text: placed.text, tables }));
  const fields: FormField[] = [];

  const add = (name: FirFieldName, value: string | undefined, spans: Array<[number, number]>, uncertain = false) => {
    // Letters the file does not name are no reading of it.
    if (!value || value.includes(UNREADABLE) || !canonical(FIR_FIELDS[name], value)) return;
    const first = spans[0]?.[0] ?? 0;
    const at = Math.max(0, starts.findLastIndex((start) => start <= first));
    const words = pages[at]!.placed.wordsIn(spans.map(([start, end]) => [start - starts[at]!, end - starts[at]!]));
    fields.push({ name, value, page: pages[at]!.page, words, rect: rectOf(words), ...(uncertain && { uncertain: true as const }) });
  };
  const addMoment = (name: FirFieldName, from: number, item: string) => {
    const moment = momentIn(item);
    if (!moment) return;
    add(name, moment.value, moment.spans.map(([start, end]) => [from + start, from + end]), OPEN.test(item) || certainMoment(moment.value) === null);
  };
  /** The part of the form from `label` to `end`, and where it begins. */
  const item = (label: RegExp, end: RegExp, longest: number): { from: number; text: string } | null => {
    const start = label.exec(text);
    if (!start) return null;
    const from = start.index + start[0].length;
    const rest = text.slice(from, from + longest);
    const stop = rest.search(end);
    return { from, text: stop === -1 ? rest : rest.slice(0, stop) };
  };

  const form = readFormFields(asPages);
  for (const name of ['firNumber', 'year', 'district', 'policeStation', 'informant'] as const) {
    const field = form[name];
    if (field) add(name, field.value, [[field.startOffset, field.endOffset]]);
  }

  const other = item(/outside\s+the\s+limit[\s\S]{0,80}?Name\s+of\s+P\.?\s?S\.?/i, /District|\n\s*6\.|Complainant/i, 200);
  const otherName = other && /^[^:\n]*:[ \t]*([^\n,]+)/.exec(other.text);
  if (other && otherName?.[1]?.trim()) {
    const start = other.from + otherName[0].length - otherName[1].length;
    add('otherStation', otherName[1].trim(), [[start, start + otherName[1].length]]);
  }

  // Three different times, which the form prints under three labels.
  const registered = item(/Date\s+and\s+Time\s+of\s+FIR/i, /\n\s*2\.|\bActs\b/i, 160);
  if (registered) addMoment('registeredAt', registered.from, registered.text);
  const received = item(/\S{6,14}\s+received\s+at/i, /General\s+Diary|\n\s*4\.|Type\s+of\s+Information/i, 260);
  if (received) addMoment('receivedAt', received.from, received.text);
  const occurred = item(/Occurrence\s+of\b/i, RECEIVED, 700);
  if (occurred) addOccurrence(occurred);

  // Older forms print the occurrence and the information received below the diary, with numbers of their own.
  const diary = item(/General\s+Diary\s+Reference/i, /\n\s*4\.|Type\s+of\s+Information|Occurrence|Information\s+Received|\bDay\b/i, 200);
  const entry = diary && (captured(diary.text, /Entry\s+No\.?[^:\n]*:\s*([\d०-९]{1,8})(?!\d)/i)
    // The label runs on under the next column. Its number is the first one behind it, before the date, and ends its line. Behind
    // letters the file does not name, a number may belong to the next item.
    ?? captured(diary.text, /Entry\s+No\b[^\d०-९\uFFFD]*[\s:).]([\d०-९]{1,8})(?=\s*(?:\n|$))/i));
  if (diary && entry) add('diaryEntry', entry.value, [[diary.from + entry.startOffset, diary.from + entry.endOffset]]);

  const person = item(/Complainant[\s/]*Informant/i, /Details\s+of\s+known/i, 3000);
  if (person) {
    const relative = between(person.text, /(?:Father|Husband|Mother|Guardian)[^:\n]*:/i, /\n|$/);
    if (relative) add('informantRelative', relative.value, [[person.from + relative.startOffset, person.from + relative.endOffset]]);
    const phone = /(?:Phone\s*number|Mobile|दूरभाष|मोबाइल)[^\d]{0,120}?((?:\+?91[-\s]?|0)?[6-9]\d{4}[- ]?\d{5})(?!\d)/i.exec(plainDigits(person.text));
    if (phone) {
      const start = phone.index + phone[0].length - phone[1]!.length;
      add('informantPhone', person.text.slice(start, start + phone[1]!.length), [[person.from + start, person.from + start + phone[1]!.length]]);
    }
  }

  // These stand in tables; a scan has no ruled lines the service can see, so its text is taken as printed.
  const acts = item(/\bActs\b[^\n]*Sections[^\n]*/i, /\n\s*3\.|\n[^\n]{0,8}Occurrence\s+of|Occurrence\s+of/i, 600);
  const printed = acts?.text.replace(/\s+/g, ' ').trim().replace(/^(?:\([^()\d]*\) )?1\.? (?=\D)/, '');
  // Without a number it is no list of sections: a form filled in by hand gives only pieces of its writing here.
  if (acts && (form.actsAndSections || /\d{2}/.test(plainDigits(printed ?? '')))) add('actsAndSections', form.actsAndSections?.value ?? printed, [[acts.from, acts.from + acts.text.length]]);
  if (form.accusedParticulars) add('accusedParticulars', form.accusedParticulars.value, placesOf(form.accusedParticulars.value, form.accusedParticulars.endOffset));

  return fields;

  function addOccurrence({ from, text: body }: { from: number; text: string }) {
    // The labels of the two dates and two times run into each other in the text, so the order decides.
    const found = typedValues(body);
    const of = (kind: string) => found.filter((v) => v.kind === kind).map((v): [string, number] => [v.value, from + v.start]);
    const dates = of('date'), times = of('time');
    const open = OPEN.test(body);
    (['occurredFrom', 'occurredTo'] as const).forEach((name, i) => {
      const date = dates[i];
      if (!date) return;
      const time = times.length === dates.length || i === 0 ? times[i] : undefined;
      const value = time ? `${date[0]} ${time[0]}` : date[0];
      add(name, value, [date, ...(time ? [time] : [])].map(([v, start]) => [start, start + v.length]), open || certainMoment(value) === null);
    });
  }

  /** Where the names of a table stand in the text after its heading. */
  function placesOf(names: string, after: number): Array<[number, number]> {
    return names.split('; ').flatMap((name) => {
      const start = text.indexOf(name, after);
      return start === -1 ? [] : [[start, start + name.length] as [number, number]];
    });
  }
}
