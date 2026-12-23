/**
 * Reads the printed First Information Report, NCRB form I.I.F.-I.
 *
 * Every label is printed in English and in the language of the state, and long ones run on to the
 * next line, so "label: value" line by line does not work here. The form's items keep their order
 * and their English wording everywhere, and those are what this goes by.
 */
import type { PageText } from '../types.js';
import type { ExtractedFieldInfo, RecognizedFields } from '../doc/extract-structured-fields.js';
import { phonesIn, splitName, type Party } from '../doc/extract-parties.js';
import { itemsTogether } from './fir-items.js';

type Row = Array<string | null>;

/** The labels of the form are not evidence; what the complainant said is. */
export type FormSection = 'form' | 'contents';

const TITLE = /FIRST\s+INFORMATION\s+REPORT/i;
// Read from a picture, the full stops of these initials come and go.
const PRINTED_BY = /\bN\.?\s?C\.?\s?R\.?\s?B\b|\bI\.\s?I\.?\s?F\b/i;
const CONTENTS_START = /First\s+Information\s+contents[^:\n]*:?/i;
const CONTENTS_END = /(?:^|\n)[^\n]{0,8}Action\s+taken/i;
/** The top of every page: "N.C.R.B (एन.सी.आर.बी)". */
const PAGE_HEADING = /^\s*N\.?\s?C\.?\s?R\.?\s?B\b[^\n]*\n?/i;
/** Item 1. Some states print "District" alone. "District (State)" is the last line of item 5. */
const DISTRICT = String.raw`District(?:\/Unit)?(?!\s*\(State)`;
/** The line of item 3(b). It ends item 3(a), also where a picture reader got its first word wrong. */
export const RECEIVED = /\S{6,14}\s+received\b/i;
const UNKNOWN = /(?:^|\s)(?:अज्ञात|અજ્ઞાત|unknown)(?=\s|$)/giu;

/** So many items show the form. Other police forms share up to three of them. */
const ENOUGH_ITEMS = 4;

export function isFirForm(text: string): boolean {
  return (TITLE.test(text) && PRINTED_BY.test(text)) || itemsTogether(text) >= ENOUGH_ITEMS;
}

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim();

/** What stands between two labels, and where. Null when either is missing or nothing is between. */
export function between(text: string, from: RegExp, to: RegExp): ExtractedFieldInfo | null {
  const start = from.exec(text);
  if (!start) return null;
  const startOffset = start.index + start[0].length;
  const end = to.exec(text.slice(startOffset));
  if (!end) return null;
  const value = oneLine(text.slice(startOffset, startOffset + end.index));
  return value ? { value, startOffset, endOffset: startOffset + end.index } : null;
}

/** The first bracketed group of a label found by `label`, as its value. */
export function captured(text: string, label: RegExp): ExtractedFieldInfo | null {
  const match = label.exec(text);
  if (!match?.[1]) return null;
  const startOffset = match.index + match[0].lastIndexOf(match[1]);
  return { value: oneLine(match[1]), startOffset, endOffset: startOffset + match[1].length };
}

/** The numbered rows under the heading `heading` matches, also when they run on to the next page. */
function rowsUnder(pages: PageText[], heading: RegExp): Row[] {
  const rows: Row[] = [];
  let columns = 0;
  for (const table of pages.flatMap((page) => (page.tables ?? []) as Row[][])) {
    const first = table[0];
    if (!first) continue;
    const isHeading = !/^\d+$/.test(first[0]?.trim() ?? '');
    if (isHeading) columns = heading.test(first.join(' ')) ? first.length : 0;
    if (columns === 0 || first.length !== columns) continue;
    rows.push(...table.filter((row) => /^\d+$/.test(row[0]?.trim() ?? '')));
  }
  return rows;
}

function district(text: string): ExtractedFieldInfo | null {
  // A long name is pushed to the line below, after the station and the year.
  return captured(text, new RegExp(String.raw`${DISTRICT}[^:\n]*:[ \t]*([^\n:]*?)[ \t]*\bP\.?\s?S\.`, 'i'))
    // Three letters are easily misread; the label in the language of the state stands behind them.
    ?? captured(text, new RegExp(String.raw`${DISTRICT}[^:\n]*:[ \t]*([^\n:]*?)[ \t]*\S{2,6}[ \t]*\((?:थाना|पुलिस|पोलीस|પોલીસ)[^:\n]*:`, 'i'))
    ?? captured(text, new RegExp(String.raw`${DISTRICT}[^\n]*Year[^:\n]*:[ \t]*\d{4}[ \t]*\n([^\n:]+)\n`, 'i'));
}

function occurrence(text: string): ExtractedFieldInfo | null {
  const item = between(text, /Occurrence\s+of\b[^:\n]*:?/i, RECEIVED);
  if (!item) return null;
  const [fromDate, toDate = fromDate] = item.value.match(/\b\d{2}\/\d{2}\/\d{4}\b/g) ?? [];
  if (!fromDate) return null;
  const [fromTime, toTime = fromTime] = item.value.match(/\b\d{2}:\d{2}\b/g) ?? [];
  const from = [fromDate, fromTime].filter(Boolean).join(' ');
  const to = [toDate, toTime].filter(Boolean).join(' ');
  const place = between(text, /\(.\)\s*Address[^:\n]*:/i, /\(.\)?\s*In\s+case/i)?.value.replace(/[\s,]+$/, '');
  const when = from === to ? from : `${from} to ${to}`;
  return { ...item, value: place ? `${when}; ${place}` : when };
}

/** The complainant with their own phone. Their father's or husband's name is the next item. */
function complainant(text: string): { party: Party; field: ExtractedFieldInfo } | null {
  const item = /Complainant[\s/]*Informant[^:\n]*:([\s\S]*?)Details\s+of\s+known/i.exec(text);
  if (!item?.[1]) return null;
  const field = between(item[1], /\(\S{1,2}\)\s*Name[^:\n]*:/i, /\n\s*\(|\(b\)|(?:Father|Husband|Mother|Guardian)\W/i);
  const named = field && splitName(field.value);
  if (!named) return null;
  const phone = /(?:Phone\s*number|दूरभाष)[\s\S]{0,200}/i.exec(item[1])?.[0] ?? '';
  const offset = item.index + item[0].indexOf(item[1]);
  return {
    party: { name: named.name, phones: phonesIn(phone), accounts: [], vehicles: [] },
    field: { value: named.name, startOffset: offset + field.startOffset, endOffset: offset + field.endOffset },
  };
}

/** The accused the form has a name for. "Unknown" fills an empty name, or stands in for a surname. */
function accusedNames(pages: PageText[]): string[] {
  const names = rowsUnder(pages, /Alias[\s\S]*Relative/i)
    .map((row) => splitName(oneLine((row[1] ?? '').replace(UNKNOWN, ' ')))?.name)
    .filter((name): name is string => name !== undefined);
  return [...new Set(names)];
}

export function readFirForm(pages: PageText[]): RecognizedFields | null {
  return isFirForm(textOf(pages)) ? readFormFields(pages) : null;
}

export const textOf = (pages: Array<{ text: string }>): string => pages.map((page) => page.text).join('\n\n');

/** For pages known to be the form. One reading of them may have missed its title. */
export function readFormFields(pages: PageText[]): RecognizedFields {
  const text = textOf(pages);
  const fields: RecognizedFields = {};
  const set = (name: Exclude<keyof RecognizedFields, 'parties'>, field: ExtractedFieldInfo | null) => {
    if (field?.value) fields[name] = field;
  };
  /** A value taken from a table is given the place of its heading. */
  const fromTable = (value: string, heading: RegExp): ExtractedFieldInfo | null => {
    const at = heading.exec(text);
    return value && at ? { value, startOffset: at.index, endOffset: at.index + at[0].length } : null;
  };

  set('district', district(text));
  set('policeStation', captured(text, new RegExp(String.raw`${DISTRICT}[^\n]*?\bP\.?\s?S\.[^:\n]*:[ \t]*([^\n:]*?)[ \t]*Year`, 'i'))
    // The line has three labels, so what follows the second one is the station, however its label was read.
    ?? captured(text, new RegExp(String.raw`${DISTRICT}[^:\n]*:[^:\n]*:[ \t]*([^\n:]*?)[ \t]*(?:Year|\S{2,6}[ \t]*\((?:वर्ष|વર્ષ)\))`, 'i')));
  set('year', captured(text, /Year[^:\n]*:\s*(\d{4})\b/i) ?? captured(text, /\((?:वर्ष|વર્ષ)\)[^:\n]*:\s*(\d{4})\b/i));
  set('firNumber', captured(text, /FIR\s+No\.?[^:\n]*:\s*(\d{1,6})\b/i));
  set('occurrenceDetails', occurrence(text));
  const contents = between(text, CONTENTS_START, CONTENTS_END);
  // The number at the foot of the page is not part of what was said.
  const account = splitFirPages(pages)
    .filter((part) => part.section === 'contents')
    .map((part) => part.text.replace(new RegExp(`\\n\\s*${part.pageNumber}\\s*$`), ''));
  set('contents', contents && { ...contents, value: oneLine(account.join(' ')) });

  const acts = rowsUnder(pages, /Acts[\s\S]*Sections/i)
    .map((row) => [row[1], row[2]].map((cell) => oneLine(cell ?? '')).filter(Boolean).join(': '));
  set('actsAndSections', fromTable(acts.filter(Boolean).join('; '), /Acts[^\n]*Sections/i));

  const accused = accusedNames(pages);
  set('accusedParticulars', fromTable(accused.join('; '), /Details\s+of\s+known/i));

  const informant = complainant(text);
  set('informant', informant?.field ?? null);

  const parties = [
    ...(informant ? [informant.party] : []),
    ...accused.map((name) => ({ name, phones: [], accounts: [], vehicles: [] })),
  ];
  if (parties.length > 0) fields.parties = parties;
  return fields;
}

/** Cuts the pages where the complainant's account begins and ends. Nothing is left out. */
export function splitFirPages(pages: PageText[]): Array<PageText & { section: FormSection }> {
  const parts: Array<PageText & { section: FormSection }> = [];
  let state: 'before' | 'inside' | 'after' = 'before';

  for (const page of pages) {
    const add = (text: string, section: FormSection) => {
      if (text.trim()) parts.push({ ...page, text: text.trim(), section });
    };
    let rest = page.text;
    if (state === 'before') {
      const start = CONTENTS_START.exec(rest);
      const cut = start ? start.index + start[0].length : rest.length;
      add(rest.slice(0, cut), 'form');
      rest = rest.slice(cut);
      if (start) state = 'inside';
    } else if (state === 'inside') {
      const heading = PAGE_HEADING.exec(rest)?.[0] ?? '';
      add(heading, 'form');
      rest = rest.slice(heading.length);
    }
    if (state === 'inside') {
      const end = CONTENTS_END.exec(rest);
      const cut = end ? end.index : rest.length;
      add(rest.slice(0, cut), 'contents');
      rest = rest.slice(cut);
      if (end) state = 'after';
    }
    if (state === 'after') add(rest, 'form');
  }
  return parts;
}
