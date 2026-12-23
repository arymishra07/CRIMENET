/** Tables in text whose columns are kept apart by spaces only: printed ones, and lists with one space between the values. */
import { isFilled, type TableRow } from './table.js';

/** A line that begins with a day is a row of the table. */
const DATED = /^\s*(?:\d+\s+)?(?:\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}|\d{1,2}[ -][A-Za-z]{3,9}[ -,]+\d{2,4}|\d{4}-\d\d-\d\d)\b/;
const RULER = /^[\s\-=_+|*.]+$/;
const TAB = 8;

const spread = (line: string) => line.replace(/\t/g, (_, at: number) => ' '.repeat(TAB - (at % TAB)));
const phrases = (line: string) => line.trim().split(/\s{2,}/).filter(Boolean);

/** Where each column but the last ends: the widest stripe between two headings that is empty in all these lines. */
function bordersOf(heading: string, lines: string[]): number[] {
  const all = [heading, ...lines];
  const middles = [...heading.matchAll(/\S+(?: \S+)*/g)].map((phrase) => phrase.index + phrase[0].length / 2);
  return middles.slice(1).flatMap((right, i) => {
    let widest = { start: 0, length: 0 };
    let length = 0;
    for (let at = Math.floor(middles[i]!); at <= right; at++) {
      length = all.every((line) => (line[at] ?? ' ') === ' ') ? length + 1 : 0;
      if (length > widest.length) widest = { start: at - length + 1, length };
    }
    return widest.length > 0 ? [widest.start + widest.length] : [];
  });
}

const DAY = /^\d{1,4}[/.-]\d{1,2}[/.-]\d{2,4}$/;
const CLOCK = /^\d{1,2}:\d{1,2}(?::\d{1,2})?$/;
const LOOKED_AT = 400;

/**
 * A list a program wrote with one space between the values: every line holds a day and has as many values as the
 * next. Null for any other text. A heading with one word less than the lines stands for day and time together.
 */
export function spacedRows(text: string): TableRow[] | null {
  const lines = text.split('\n').map((line) => line.trim());
  const valuesOf = (line: string) => line.split(' ');
  const dated = lines.filter((line) => valuesOf(line).some((value) => DAY.test(value))).slice(0, LOOKED_AT).map(valuesOf);
  const many = dated[0]?.length ?? 0;
  const heading = lines.find(Boolean);
  if (many < 4 || dated.length < 2 || dated.some((values) => values.length !== many || values.includes(''))) return null;
  const clock = dated[0]!.findIndex((_, at) => at > 0 && dated.every((values) => DAY.test(values[at - 1]!) && CLOCK.test(values[at]!)));
  const isJoined = clock > 0 && valuesOf(heading!).length === many - 1;
  return lines.flatMap((line, at) => {
    if (line === '') return [];
    const cells = valuesOf(line);
    if (isJoined && cells.length === many) cells.splice(clock - 1, 2, `${cells[clock - 1]} ${cells[clock]}`);
    return [{ row: at + 1, cells }];
  });
}

export function fixedWidthRows(text: string): TableRow[] {
  const lines = text.replace(/\f/g, '\n').split('\n').map(spread);
  const first = lines.findIndex((line) => DATED.test(line));
  const dated = lines.filter((line) => DATED.test(line));
  let heading = first - 1;
  while (heading >= 0 && (RULER.test(lines[heading]!) || phrases(lines[heading]!).length < 3)) heading--;
  const cuts = first < 0 || heading < 0 ? [] : bordersOf(lines[heading]!, dated);
  return lines.flatMap((line, at) => {
    if (RULER.test(line)) return [];
    // Titles and closing lines keep to no column, so only what is under the heading is cut by it.
    const cells = cuts.length > 0 && at >= heading ? [0, ...cuts].map((from, i) => line.slice(from, cuts[i]).trim()) : phrases(line);
    return isFilled(cells) ? [{ row: at + 1, cells }] : [];
  });
}
