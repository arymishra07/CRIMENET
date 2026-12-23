/** Tables in text files: comma, tab, semicolon or bar between the values, or columns kept apart by spaces. */
import { decodeText } from './decode-text.js';
import { fixedWidthRows, spacedRows } from './read-fixed-width.js';
import { inTurns, isFilled, type OpenedTable, type TableRow } from './table.js';

const SEPARATORS = [',', '\t', ';', '|'];
/** Lines looked at to find the separator. */
const LOOKED_AT = 400;
/** A value in quotation marks may hold line breaks, but not this many. */
const LINES_IN_A_VALUE = 60;

export interface TextShape {
  /** Null: the columns are kept apart by spaces. */
  separator: string | null;
  /** Values in most of the lines. */
  columns: number;
}

/** Files of old Macs end a line with a bare carriage return. */
const evenLines = (text: string) => (text.includes('\n') ? text.replaceAll('\r\n', '\n') : text.replaceAll('\r', '\n'));

/** The values of one line, without a look at quotation marks. */
const plainCount = (line: string, separator: string) => line.split(separator).length;

/**
 * One value in quotation marks that begins at `from`. Null: it is never closed, or a line below it is a whole row of
 * its own, so the mark at the front is only a letter.
 */
function quoted(text: string, from: number, separator: string, columns: number): { value: string; end: number } | null {
  let value = '';
  let lines = 0;
  for (let at = from + 1; at < text.length; at++) {
    const letter = text[at]!;
    if (letter === '"') {
      if (text[at + 1] === '"') {
        value += '"';
        at++;
        continue;
      }
      let next = at + 1;
      while (text[next] === ' ' && separator !== ' ') next++;
      if (next >= text.length || text[next] === separator || text[next] === '\n') return { value, end: next };
    } else if (letter === '\n') {
      const end = text.indexOf('\n', at + 1);
      const line = text.slice(at + 1, end < 0 ? text.length : end);
      if (++lines > LINES_IN_A_VALUE || (columns > 1 && plainCount(line, separator) === columns && !line.includes('"'))) return null;
    }
    value += letter;
  }
  return null;
}

/** Every line with something in it. The number is that of the line it begins on. */
export function* separatedRows(text: string, separator: string, columns = 0): Generator<TableRow> {
  let row = 0;
  for (let start = 0; start < text.length;) {
    row++;
    const lineEnd = text.indexOf('\n', start);
    const end = lineEnd < 0 ? text.length : lineEnd;
    const line = text.slice(start, end);
    if (!line.includes('"')) {
      const cells = line.split(separator).map((cell) => cell.trim());
      if (isFilled(cells)) yield { row, cells };
      start = end + 1;
      continue;
    }
    const cells: string[] = [];
    let at = start;
    let breaks = 0;
    for (;;) {
      while (text[at] === ' ') at++;
      const inside = text[at] === '"' ? quoted(text, at, separator, columns) : null;
      let stop: number;
      if (inside) {
        cells.push(inside.value);
        breaks += inside.value.split('\n').length - 1;
        stop = inside.end;
      } else {
        const nextLine = text.indexOf('\n', at);
        const nextCell = text.indexOf(separator, at);
        const last = nextLine < 0 ? text.length : nextLine;
        stop = nextCell < 0 || nextCell > last ? last : nextCell;
        cells.push(text.slice(at, stop).trim());
      }
      at = stop + 1;
      if (stop >= text.length || text[stop] === '\n') break;
    }
    if (isFilled(cells)) yield { row, cells };
    row += breaks;
    start = at;
  }
}

/** Most lines have wide gaps, and their only commas stand inside sums: a printed table, not one with separators. */
function isPrinted(text: string): boolean {
  const lines = text.slice(0, 200_000).split('\n').filter((line) => /\d/.test(line)).slice(0, LOOKED_AT);
  const printed = lines.filter((line) => /\S {2,}\S.* {2,}\S/.test(line) && !/[,\t;|]/.test(line.replace(/(?<=\d),(?=\d{2,3}(?!\d))/g, '')));
  return printed.length > lines.length / 2;
}

/** The separator that gives the same number of values in most lines, not the one that occurs most: sums and names hold commas. */
export function shapeOf(text: string): TextShape {
  const said = /^\ufeff?sep=(.)[\r\n]/i.exec(text)?.[1];
  if (!said && isPrinted(text)) return { separator: null, columns: 1 };
  let best: TextShape & { score: number } = { separator: null, columns: 1, score: 0 };
  for (const separator of said ? [said] : SEPARATORS) {
    const counts = new Map<number, number>();
    let seen = 0;
    for (const { cells } of separatedRows(text.slice(0, 200_000), separator)) {
      counts.set(cells.length, (counts.get(cells.length) ?? 0) + 1);
      if (++seen === LOOKED_AT) break;
    }
    for (const [columns, times] of counts) {
      if (columns < 2) continue;
      // Lines alike are what counts. A comma stands in every sum too; the others hardly occur inside a value.
      const score = times * Math.min(columns, 12) * (separator === ',' ? 1 : 3) + (times > 1 ? 1000 : 0);
      if (score > best.score) best = { separator, columns, score };
    }
  }
  return { separator: said ?? best.separator, columns: best.columns };
}

/** Text up to this length is counted row by row; of a longer one only the lines are, which is quick. */
const COUNTED_UP_TO = 2_000_000;

function countLines(text: string): number {
  let count = 0;
  for (let start = 0; start < text.length;) {
    const at = text.indexOf('\n', start);
    const end = at < 0 ? text.length : at;
    if (end > start) count++;
    start = end + 1;
  }
  return count;
}

export function openTextTable(bytes: Buffer): OpenedTable {
  const text = evenLines(decodeText(bytes));
  const { separator, columns } = shapeOf(text);
  const spaced = separator === null ? spacedRows(text) ?? fixedWidthRows(text) : null;
  // "sep=;" in the first line is an order to Excel and no row.
  const skip = /^sep=.\n/i.test(text) ? 1 : 0;
  const rows = () => spaced ?? separatedRows(text, separator!, columns);
  let count = spaced?.length ?? 0;
  if (!spaced && text.length > COUNTED_UP_TO) count = countLines(text);
  else if (!spaced) for (const _ of rows()) count++;
  return {
    kind: 'text',
    notes: [],
    sheets: [{ name: '', hidden: false, rows: count - skip }],
    async* read() {
      for await (const row of inTurns(rows())) if (row.row > skip) yield row;
    },
  };
}
