/**
 * Excel files of 2007 and later. The parts of the file are read as a stream, so a long table neither fills the memory
 * nor stops other requests. Any sheet can be read, and a row keeps the number Excel shows.
 */
import { SaxesParser, type SaxesTagPlain } from 'saxes';
import yauzl from 'yauzl';
import { AppError } from '../types/app-error.js';
import { isFilled, letOthersIn, type OpenedTable, type SheetInfo, type TableRow } from './table.js';

/** What all parts of one file may come to when unpacked. */
const MAX_UNPACKED = 2 * 1024 ** 3;
const MAX_TEXTS = 300 * 1024 ** 2;
const MAX_COLUMNS = 2000;
/** Numbers of the forms for days and times that Excel has built in. */
const DATE_FORMATS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 45, 46, 47, 50, 51, 52, 53, 54, 55, 56, 57, 58]);
export const NOT_CALCULATED = '#NOT CALCULATED';

export const damaged = () => AppError.unprocessable(422, 'This table is damaged or was cut off, so it cannot be opened. Upload it again, or open it and save it anew.');
const tooLarge = () => AppError.unprocessable(422, 'This table is larger inside than can be read. Split it and upload the parts.');

type Parts = Map<string, yauzl.Entry>;
interface Package { file: yauzl.ZipFile; parts: Parts }

const unzip = (bytes: Buffer) => new Promise<Package>((resolve, reject) => {
  yauzl.fromBuffer(bytes, { lazyEntries: true }, (error, file) => {
    if (error || !file) return reject(error);
    const parts: Parts = new Map();
    let size = 0;
    file.on('error', reject);
    file.on('entry', (entry: yauzl.Entry) => {
      size += entry.uncompressedSize;
      if (size > MAX_UNPACKED) return reject(tooLarge());
      parts.set(entry.fileName.replace(/^\/+/, '').toLowerCase(), entry);
      file.readEntry();
    });
    file.on('end', () => resolve({ file, parts }));
    file.readEntry();
  });
});

async function* textOf({ file, parts }: Package, name: string): AsyncGenerator<string> {
  const part = parts.get(name.toLowerCase());
  if (!part) return;
  const stream = await new Promise<NodeJS.ReadableStream & { destroy(): void }>((resolve, reject) => {
    file.openReadStream(part, (error, opened) => (error || !opened ? reject(error) : resolve(opened as never)));
  });
  const decoder = new TextDecoder('utf-8', { fatal: true });
  try {
    for await (const bytes of stream) yield decoder.decode(bytes as unknown as Uint8Array, { stream: true });
    yield decoder.decode();
  } finally {
    stream.destroy();
  }
}

/** The name without the short form a producer put before it. */
const plain = (name: string) => name.slice(name.indexOf(':') + 1);
interface Handlers { open?(name: string, attributes: Record<string, string>): void; close?(name: string): void; text?(text: string): void }

function parserFor({ open, close, text }: Handlers): SaxesParser {
  const parser = new SaxesParser();
  parser.on('error', (error) => { throw error; });
  parser.on('doctype', () => { throw damaged(); });
  if (open) parser.on('opentag', (tag) => open(plain((tag as SaxesTagPlain).name), tag.attributes as Record<string, string>));
  if (close) parser.on('closetag', (tag) => close(plain(tag.name)));
  if (text) { parser.on('text', text); parser.on('cdata', text); }
  return parser;
}

async function readPart(zip: Package, name: string, handlers: Handlers): Promise<void> {
  const parser = parserFor(handlers);
  let seen = false;
  for await (const piece of textOf(zip, name)) {
    seen = true;
    parser.write(piece);
  }
  if (seen) parser.close();
}

/** The texts many cells share. What stands above them as a reading help is not part of them. */
async function sharedTexts(zip: Package): Promise<string[]> {
  const texts: string[] = [];
  let text = '';
  let inside = false;
  let help = 0;
  let size = 0;
  await readPart(zip, 'xl/sharedStrings.xml', {
    open(name) {
      if (name === 'si') text = '';
      else if (name === 'rPh') help++;
      else if (name === 't') inside = help === 0;
    },
    text(piece) { if (inside) text += piece; },
    close(name) {
      if (name === 't') inside = false;
      else if (name === 'rPh') help--;
      else if (name === 'si') {
        size += text.length;
        if (size > MAX_TEXTS) throw tooLarge();
        texts.push(readable(text));
      }
    },
  });
  return texts;
}

/** Excel writes a letter XML cannot hold as _x000D_. */
const readable = (text: string) => (text.includes('_x') ? text.replace(/_x([0-9A-Fa-f]{4})_/g, (_, code: string) => String.fromCharCode(parseInt(code, 16))) : text).trim();

/** The styles whose numbers are days or times. */
async function dateStyles(zip: Package): Promise<Set<string>> {
  const own = new Map<string, boolean>();
  const styles = new Set<string>();
  let inside = false;
  let at = 0;
  await readPart(zip, 'xl/styles.xml', {
    open(name, attributes) {
      if (name === 'numFmt') {
        const code = (attributes['formatCode'] ?? '').replace(/"[^"]*"|\\.|_.|\*.|\[(?![hms]+\])[^\]]*\]/gi, '');
        own.set(attributes['numFmtId'] ?? '', /[dmyhs]/i.test(code));
      } else if (name === 'cellXfs') inside = true;
      else if (name === 'xf' && inside) {
        const id = attributes['numFmtId'] ?? '0';
        if (own.get(id) ?? DATE_FORMATS.has(Number(id))) styles.add(String(at));
        at++;
      }
    },
    close(name) { if (name === 'cellXfs') inside = false; },
  });
  return styles;
}

const two = (value: number) => String(value).padStart(2, '0');

/** A day number of Excel as the clock on the wall shows it: Excel keeps no time zone. */
function moment(serial: number, since1904: boolean): string {
  const at = new Date(Math.round((serial - 25_569 + (since1904 ? 1462 : 0)) * 86_400) * 1000);
  if (Number.isNaN(at.getTime())) return String(serial);
  const clock = `${two(at.getUTCHours())}:${two(at.getUTCMinutes())}:${two(at.getUTCSeconds())}`;
  // A time typed on its own is stored against day zero.
  if (at.getUTCFullYear() < 1900 || (since1904 && serial < 1)) return clock;
  const day = at.toISOString().slice(0, 10);
  return clock === '00:00:00' ? day : `${day} ${clock}`;
}

function columnOf(place: string | undefined): number {
  let column = 0;
  for (const letter of place ?? '') {
    const code = letter.charCodeAt(0) & ~32;
    if (code < 65 || code > 90) break;
    column = column * 26 + code - 64;
  }
  return column;
}

/** Cells joined over several rows: only the uppermost holds the value, and it holds for all of them. */
type Joined = Map<number, Array<{ from: number; to: number }>>;

async function joinedCells(zip: Package, name: string): Promise<Joined> {
  const joined: Joined = new Map();
  let rest = '';
  let found = false;
  for await (const piece of textOf(zip, name)) {
    rest += piece;
    if (!found) {
      const at = rest.search(/<(?:\w+:)?mergeCells?\b/);
      found = at >= 0;
      rest = found ? rest.slice(at) : rest.slice(-20);
    }
  }
  if (!found) return joined;
  for (const [, left, top, bottom] of rest.matchAll(/\bref="([A-Z]+)(\d+):[A-Z]+(\d+)"/g)) {
    if (top === bottom) continue;
    const column = columnOf(left);
    joined.set(column, [...(joined.get(column) ?? []), { from: Number(top), to: Number(bottom) }]);
  }
  return joined;
}

interface Book { zip: Package; texts: string[]; dates: Set<string>; since1904: boolean }

async function* rowsOf(book: Book, name: string): AsyncGenerator<TableRow> {
  const { zip, texts, dates, since1904 } = book;
  const joined = await joinedCells(zip, name);
  const ready: TableRow[] = [];
  const above = new Map<number, string>();
  let row = 0;
  let cells: string[] = [];
  let cell: { column: number; kind: string; isDate: boolean } | null = null;
  let value: string | null = null;
  let isFormula = false;
  let taking = false;
  let help = 0;

  function valueOf(kind: string, isDate: boolean): string {
    if (value === null) return isFormula ? NOT_CALCULATED : '';
    if (kind === 's') return texts[Number(value)] ?? '';
    if (kind === 'b') return value.trim() === '1' ? 'true' : 'false';
    if (kind === 'd') return value.replace('T', ' ').slice(0, 19);
    if (kind !== 'n') return readable(value);
    const number = Number(value);
    if (value.trim() === '' || Number.isNaN(number)) return value.trim();
    return isDate ? moment(number, since1904) : String(number);
  }

  const parser = parserFor({
    open(tag, attributes) {
      if (tag === 'row') {
        row = Number(attributes['r'] ?? row + 1);
        cells = [];
      } else if (tag === 'c') {
        cell = { column: columnOf(attributes['r']) || cells.length + 1, kind: attributes['t'] ?? 'n', isDate: dates.has(attributes['s'] ?? '') };
        value = null;
        isFormula = false;
      } else if (tag === 'f') isFormula = true;
      else if (tag === 'rPh') help++;
      else if (cell && (tag === 'v' || (tag === 't' && help === 0))) {
        taking = true;
        value ??= '';
      }
    },
    text(piece) { if (taking) value += piece; },
    close(tag) {
      if (tag === 'v' || tag === 't') taking = false;
      else if (tag === 'rPh') help--;
      else if (tag === 'c' && cell) {
        const { column, kind, isDate } = cell;
        cell = null;
        if (column > MAX_COLUMNS) return;
        while (cells.length < column - 1) cells.push('');
        cells[column - 1] = valueOf(kind, isDate);
      } else if (tag === 'row') {
        const filled = isFilled(cells);
        for (const [column, ranges] of joined) {
          const range = ranges.find(({ from, to }) => row >= from && row <= to);
          if (!range) continue;
          if (row === range.from) above.set(column, cells[column - 1] ?? '');
          // A row with nothing of its own is not made one by the cell above it.
          else if (filled && cells[column - 1] === '') cells[column - 1] = above.get(column) ?? '';
        }
        if (filled) ready.push({ row, cells });
      }
    },
  });

  let since = 0;
  for await (const piece of textOf(zip, name)) {
    parser.write(piece);
    for (const one of ready.splice(0)) {
      yield one;
      if (++since % 500 === 0) await letOthersIn();
    }
  }
  parser.close();
  yield* ready;
}

/** The size Excel notes for a sheet stands before its rows. It is only a hint, for the list of the sheets. */
async function notedRows(zip: Package, name: string): Promise<number | null> {
  for await (const piece of textOf(zip, name)) {
    const last = /<(?:\w+:)?dimension\b[^>]*\bref="[A-Z]+\d+:[A-Z]+(\d+)"/.exec(piece)?.[1];
    return last ? Number(last) : null;
  }
  return 0;
}

/** Up to this size, in bytes, the rows of a sheet are counted. Of a longer one Excel's own note is taken. */
const COUNTED_UP_TO = 2_000_000;

export async function openXlsx(bytes: Buffer): Promise<OpenedTable> {
  const guard = async <T>(work: () => Promise<T>): Promise<T> => {
    try {
      return await work();
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw damaged();
    }
  };
  return guard(async () => {
    const zip = await unzip(bytes);
    if (zip.parts.has('xl/workbook.bin')) throw AppError.unprocessable(422, 'This is an Excel binary file (.xlsb), which cannot be read. Save it as .xlsx and upload that.');
    if (!zip.parts.has('xl/workbook.xml')) throw damaged();
    const links = new Map<string, string>();
    await readPart(zip, 'xl/_rels/workbook.xml.rels', {
      open(name, { Id, Target = '' }) {
        if (name === 'Relationship' && Id) links.set(Id, Target.startsWith('/') ? Target.slice(1) : `xl/${Target}`);
      },
    });
    const listed: Array<SheetInfo & { part: string }> = [];
    let since1904 = false;
    await readPart(zip, 'xl/workbook.xml', {
      open(name, attributes) {
        if (name === 'workbookPr') since1904 = ['1', 'true'].includes(attributes['date1904'] ?? '');
        if (name !== 'sheet') return;
        const id = Object.entries(attributes).find(([key]) => plain(key) === 'id' && key !== 'id')?.[1] ?? '';
        const part = links.get(id) ?? '';
        // A sheet that is only a chart has no rows.
        if (/worksheets\//i.test(part)) listed.push({ name: attributes['name'] ?? '', hidden: (attributes['state'] ?? 'visible') !== 'visible', rows: null, part });
      },
    });
    if (listed.length === 0) throw damaged();
    const book: Book = { zip, texts: await sharedTexts(zip), dates: await dateStyles(zip), since1904 };
    const read = async function* (sheet: number) {
      try {
        yield* rowsOf(book, listed[sheet]!.part);
      } catch (error) {
        throw error instanceof AppError ? error : damaged();
      }
    };
    for (const [at, sheet] of listed.entries()) {
      const size = zip.parts.get(sheet.part.toLowerCase())?.uncompressedSize ?? 0;
      if (size > COUNTED_UP_TO) sheet.rows = await notedRows(zip, sheet.part);
      else {
        sheet.rows = 0;
        for await (const _ of read(at)) sheet.rows++;
      }
    }
    return { kind: 'xlsx', notes: [], sheets: listed.map(({ part: _, ...sheet }) => sheet), read };
  });
}
