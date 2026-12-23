/**
 * The rows of a table that a PDF only shows by where its words stand. The headings give the columns, the empty stripes
 * between the words their borders, and a new row begins where a day stands in the column of dates.
 */
import type { ReadWord } from '../../parsers/pdf/placed-text.js';
import { applyMapping, isUsable, normaliseHeader, suggestMapping } from '../header.js';
import { labelsOf, recordOf } from '../find-heading.js';
import { readWhen } from '../read-when.js';
import { inTurns, letOthersIn, type TableRow } from '../table.js';
import type { ColumnMapping, ImportProfileDef } from '../types.js';
import { lineKind } from '../why-refused.js';

export interface PlacedPage { page: number; words: ReadWord[] }

interface Line { page: number; words: ReadWord[]; top: number; bottom: number }
interface Columns { labels: string[]; mapping: ColumnMapping; /** Middle of each heading. */ middles: number[]; /** Right border of each column but the last. */ borders: number[] }
type Phrase = { text: string; x0: number; x1: number };

const middle = ({ top, bottom }: { top: number; bottom: number }) => (top + bottom) / 2;
const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;
export const isDay = (text: string) => (['DMY', 'MDY'] as const).some((order) => 'utc' in readWhen(text, undefined, { order }));

export function linesOf({ page, words }: PlacedPage): Line[] {
  const lines: Line[] = [];
  for (const word of [...words].sort((a, b) => middle(a) - middle(b))) {
    const last = lines.at(-1);
    if (last && middle(word) - middle(last) <= 0.45 * Math.min(word.bottom - word.top, last.bottom - last.top)) last.words.push(word);
    else lines.push({ page, words: [word], top: word.top, bottom: word.bottom });
  }
  for (const line of lines) line.words.sort((a, b) => a.x0 - b.x0);
  return lines;
}

/** "01/04/2024" is one word, "01 Apr 2024" three; a running number may stand before it. */
const beginsWithADay = ({ words }: Line) => words.length >= 3 && [0, 1].some((from) => [1, 2, 3].some((count) => isDay(words.slice(from, from + count).map(({ text }) => text).join(' '))));

/** Words with no more than a space between them. */
function phrasesOf(line: Line): Phrase[] {
  const phrases: Phrase[] = [];
  const space = (line.bottom - line.top) * 0.55;
  for (const { text, x0, x1 } of line.words) {
    const last = phrases.at(-1);
    if (last && x0 - last.x1 <= space) Object.assign(last, { text: `${last.text} ${text}`, x1: Math.max(last.x1, x1) });
    else phrases.push({ text, x0, x1 });
  }
  return phrases;
}

/** A heading over two lines: what stands below a word belongs to it. */
function joined(upper: Phrase[], lower: Phrase[]): Phrase[] {
  const all = upper.map((phrase) => ({ ...phrase }));
  for (const phrase of lower) {
    const above = all.filter((one) => one.x0 < phrase.x1 && phrase.x0 < one.x1);
    if (above.length === 1) Object.assign(above[0]!, { text: `${above[0]!.text} ${phrase.text}`, x0: Math.min(above[0]!.x0, phrase.x0), x1: Math.max(above[0]!.x1, phrase.x1) });
    else if (above.length === 0) all.push({ ...phrase });
    else return upper;
  }
  return all.sort((a, b) => a.x0 - b.x0);
}

function headingAt(lines: Line[], at: number, profile: ImportProfileDef): { phrases: Phrase[]; labels: string[]; mapping: ColumnMapping; lines: number } | null {
  const single = phrasesOf(lines[at]!);
  if (single.length < 3 || single.length > 30) return null;
  const tries = [{ phrases: single, lines: 1 }];
  const next = lines[at + 1];
  if (next && next.page === lines[at]!.page && !next.words.some(({ text }) => /\d/.test(text)) && next.top - lines[at]!.bottom < 12) tries.push({ phrases: joined(single, phrasesOf(next)), lines: 2 });
  let best: ReturnType<typeof headingAt> = null;
  for (const { phrases, lines } of tries) {
    const labels = labelsOf(phrases.map(({ text }) => text));
    const mapping = suggestMapping(labels.map(normaliseHeader), profile);
    if (isUsable(mapping, profile.fileType) && (!best || Object.keys(mapping).length > Object.keys(best.mapping).length)) best = { phrases, labels, mapping, lines };
  }
  return best;
}

/** The place between two headings that the fewest words cross. */
function bordersBetween(phrases: Phrase[], lines: Line[]): number[] {
  return phrases.slice(1).map((right, i) => {
    const left = phrases[i]!;
    const [from, to] = [Math.floor((left.x0 + left.x1) / 2), Math.ceil((right.x0 + right.x1) / 2)];
    const crossed = new Array<number>(Math.max(1, to - from + 1)).fill(0);
    for (const { words } of lines) for (const { x0, x1 } of words) for (let x = Math.max(from, Math.ceil(x0)); x <= Math.min(to, Math.floor(x1)); x++) crossed[x - from]! += 1;
    const least = Math.min(...crossed);
    let best = { start: 0, length: 0 };
    for (let start = 0; start < crossed.length;) {
      let end = start;
      while (crossed[end] === least) end++;
      if (end - start > best.length) best = { start, length: end - start };
      start = Math.max(end, start + 1);
    }
    return from + best.start + best.length / 2;
  });
}

function cellsOf({ words }: Line, { labels, borders }: Columns): string[] {
  const cells = labels.map(() => '');
  for (const { text, x0, x1 } of words) {
    const at = borders.filter((border) => (x0 + x1) / 2 > border).length;
    cells[at] = cells[at] ? `${cells[at]} ${text}` : text;
  }
  return cells;
}

const DAY_FIELDS = ['date', 'callDatetime', 'callDate'] as const;
const OF_WORDS = ['narration', 'counterpartyName', 'referenceNo', 'mode', 'roamingCircle', 'firstCellId', 'lastCellId'];

/** So many pages show where the columns lie. All of them, for every page with a heading of its own, would never end. */
const PAGES_FOR_BORDERS = 30;
const PAGES_AT_ONCE = 5;

export interface PlacedTable { rows: TableRow[]; /** Lines that could belong to the row above or the one below. */ loose: number }

/** Null when no line of the pages looks like the headings of such a table. */
export async function placedRows(pages: PlacedPage[], profile: ImportProfileDef): Promise<PlacedTable | null> {
  const all: Line[][] = [];
  for await (const page of inTurns(pages, PAGES_AT_ONCE)) all.push(linesOf(page));
  const dated: Array<Line[] | undefined> = [];
  const datedOn = (page: number) => (dated[page] ??= all[page]!.filter(beginsWithADay));
  const rows: TableRow[] = [];
  let columns: Columns | null = null;
  let loose = 0;
  const add = (line: Line, cells: string[]) => rows.push({ row: rows.length + 1, page: line.page, cells });

  for (const [page, lines] of all.entries()) {
    if (page % PAGES_AT_ONCE === 0) await letOthersIn();
    const at = lines.findIndex((_, i) => headingAt(lines, i, profile) !== null);
    const found = at < 0 ? null : headingAt(lines, at, profile)!;
    const isFirst = columns === null;
    if (!found && isFirst) {
      for (const line of lines) add(line, [phrasesOf(line).map(({ text }) => text).join('  ')]);
      continue;
    }
    if (found) {
      const middles = found.phrases.map(({ x0, x1 }) => (x0 + x1) / 2);
      const isSame = columns && middles.length === columns.middles.length && middles.every((x, i) => Math.abs(x - columns!.middles[i]!) < 6);
      if (!isSame) {
        // The borders come from this page and those after it, so that one long word does not move them.
        const below = [...datedOn(page).filter(({ top }) => top > lines[at]!.top), ...all.slice(page + 1, page + PAGES_FOR_BORDERS).flatMap((_, i) => datedOn(page + 1 + i))];
        columns = { labels: found.labels, mapping: found.mapping, middles, borders: bordersBetween(found.phrases, below) };
      }
      // The letterhead is shown once. On the pages after the first it says the same.
      if (isFirst) {
        for (const line of lines.slice(0, at)) add(line, [phrasesOf(line).map(({ text }) => text).join('  ')]);
        add(lines[at]!, found.phrases.map(({ text }) => text));
      }
    }
    loose += takeLines(lines.slice(found ? at + found.lines : 0), columns!, add, rows);
  }
  return columns && { rows, loose };
}

/** Puts the lines of one page together to rows. Returns how many could not be given to one. */
function takeLines(lines: Line[], columns: Columns, add: (line: Line, cells: string[]) => void, rows: TableRow[]): number {
  const wordColumns = columns.labels.map((label) => Object.entries(columns.mapping).filter(([, name]) => name === normaliseHeader(label)).every(([field]) => OF_WORDS.includes(field)));
  const read = lines.map((line) => {
    const cells = cellsOf(line, columns);
    const values = applyMapping(recordOf(columns.labels, cells), columns.mapping);
    const isDated = DAY_FIELDS.some((field) => values[field] && isDay(values[field]!));
    // More words of the text above or below: nothing stands under the date, the numbers and the amounts.
    const isMore = !isDated && cells.every((cell, i) => cell === '' || wordColumns[i]) && lineKind(cells) === null;
    return { line, cells, isDated, isMore };
  });
  const gaps = read.slice(1).map(({ line }, i) => line.top - read[i]!.line.top);
  const usual = median(gaps.filter((gap) => gap > 0));
  let loose = 0;

  for (let at = 0; at < read.length;) {
    const { line, cells, isMore } = read[at]!;
    if (!isMore) {
      add(line, cells);
      at++;
      continue;
    }
    let end = at;
    while (end < read.length && read[end]!.isMore) end++;
    const own = splitAt(read.slice(Math.max(0, at - 1), Math.min(read.length, end + 1)).map((one) => one.line), at > 0 && read[at - 1]!.isDated, end < read.length && read[end]!.isDated, end - at, usual);
    if (own === null) loose += end - at;
    else {
      const above = rows.at(-1);
      for (const more of read.slice(at, at + own)) if (above) joinTo(above.cells, more.cells);
      if (end < read.length && own < end - at) {
        const below = read[end]!.cells;
        const before = columns.labels.map(() => '');
        for (const more of read.slice(at + own, end)) joinTo(before, more.cells);
        read[end]!.cells = below.map((cell, i) => [before[i], cell].filter(Boolean).join(' '));
      }
    }
    at = end;
  }
  return loose;
}

function joinTo(cells: string[], more: string[]): void {
  more.forEach((cell, i) => { if (cell) cells[i] = [cells[i], cell].filter(Boolean).join(' '); });
}

/**
 * How many of the lines between two rows belong to the row above. Usually all; where the day stands beside the middle of
 * the text, the space between the rows tells. Null: it cannot be told.
 */
function splitAt(lines: Line[], hasAbove: boolean, hasBelow: boolean, count: number, usual: number): number | null {
  if (!hasAbove && !hasBelow) return null;
  const top = lines.map((line) => line.top);
  const gaps = top.slice(1).map((y, i) => y - top[i]!);
  if (!hasAbove) return gaps.length > 0 && Math.max(...gaps) <= usual * 1.8 ? 0 : null;
  if (!hasBelow) {
    let own = 0;
    while (own < count && gaps[own]! <= usual * 1.8) own++;
    return own === 0 ? null : own;
  }
  const widest = Math.max(...gaps);
  const at = gaps.indexOf(widest);
  const others = gaps.filter((_, i) => i !== at);
  // The same space everywhere: the text runs on below the day, as nearly all banks print it.
  return others.every((gap) => gap * 1.15 < widest) ? at : count;
}
