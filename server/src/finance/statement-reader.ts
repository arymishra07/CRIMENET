/**
 * Reads a bank statement saved as a CSV file: the labelled lines around the table and every entry in
 * it. A row or label that cannot be read for certain is reported, never left out in silence.
 */
import { parse } from 'csv-parse/sync';
import * as iconv from 'iconv-lite';
import { normaliseHeader } from '../importers/header.js';
import { parseDrCrDirection } from '../importers/normalise-amount.js';
import bankProfile from '../importers/profiles/generic-bank.profile.json' with { type: 'json' };
import { detectDelimiter, detectEncoding } from '../importers/reader.js';
import { dayIn } from './day.js';
import type { Unknown } from './document-reader.js';
import { decimalText, parseMoney, type Currency } from './money.js';

export interface StatementEntry {
  /** Line of the file. */
  row: number;
  /** Year-month-day. */
  date: string;
  /** Money in is positive, money out negative. */
  minor: bigint;
  balance: bigint | null;
  reference: string;
  narration: string;
}
export type StatementField = 'account' | 'currency' | 'from' | 'to' | 'opening' | 'closing' | 'statedEntries';
export interface SeenInStatement { field: StatementField; raw: string; value: string | null; unit?: Currency; row: number }

export interface StatementReading {
  account: string | null;
  currency: Currency | null;
  from: string | null;
  to: string | null;
  opening: bigint | null;
  closing: bigint | null;
  /** The number of entries the statement itself gives. */
  statedEntries: number | null;
  unknown: Partial<Record<StatementField, Unknown>>;
  /** The sums of all debits and all credits that the statement itself gives. */
  statedSums: { debits: bigint; credits: bigint } | null;
  hasTable: boolean;
  /** As they stand in the file. */
  entries: StatementEntry[];
  /** The last entry stands at the top. */
  newestFirst: boolean;
  unreadableRows: number[];
  seen: SeenInStatement[];
}

const LABELS: Array<[StatementField | 'period', RegExp]> = [
  ['opening', /^(?:opening\s+bal(?:ance)?|(?:balance\s+)?(?:b\/f|brought\s+forward)|balance\s+bf)\b\.?(?:\s+(?:as\s+)?on\s+\d[\d/.-]+)?/i],
  ['closing', /^(?:closing\s+bal(?:ance)?|(?:balance\s+)?(?:c\/f|carried\s+forward)|balance\s+cf)\b\.?(?:\s+(?:as\s+)?on\s+\d[\d/.-]+)?/i],
  ['account', /^(?:account|a\/c)\s*(?:no|number)\b\.?/i],
  ['currency', /^currency\b/i],
  ['statedEntries', /^(?:number\s+of|no\.?\s+of|total)\s+(?:entries|transactions)\b/i],
  ['period', /^(?:statement\s+(?:of\s+account\s+)?)?(?:for\s+the\s+)?period\b(?!\s+(?:from|to)\b)/i],
  ['from', /^(?:statement\s+)?(?:period\s+)?from(?:\s+date)?\b/i],
  ['to', /^(?:statement\s+)?(?:period\s+)?to(?:\s+date)?\b/i],
];
/** Headings of a summary that gives its numbers in the line below. */
const SUMMARY: Array<['opening' | 'closing' | 'debitCount' | 'creditCount' | 'debits' | 'credits', RegExp]> = [
  ['opening', LABELS[0]![1]], ['closing', LABELS[1]![1]],
  ['debitCount', /^(?:(?:dr|debit|withdrawal)s?\.?\s+count|(?:no\.?|number)\s+of\s+(?:debits|withdrawals))$/i],
  ['creditCount', /^(?:(?:cr|credit|deposit)s?\.?\s+count|(?:no\.?|number)\s+of\s+(?:credits|deposits))$/i],
  ['debits', /^(?:total\s+)?(?:debits?|withdrawals?)(?:\s+(?:amount|amt\.?))?$/i],
  ['credits', /^(?:total\s+)?(?:credits?|deposits?)(?:\s+(?:amount|amt\.?))?$/i],
];
const labelOf = (text: string) => LABELS.find(([, label]) => label.test(text));

interface CsvRow { cells: string[]; row: number }
type Column = 'date' | 'narration' | 'referenceNo' | 'withdrawal' | 'deposit' | 'amount' | 'drCr' | 'balance';

function recordsOf(bytes: Buffer): CsvRow[] {
  const text = iconv.decode(bytes, detectEncoding(bytes)).replace(/^\ufeff/, '');
  const rows = parse(text, { delimiter: detectDelimiter(text.slice(0, 2048)), relax_column_count: true, relax_quotes: true, skip_empty_lines: true, trim: true, info: true }) as unknown as
    Array<{ record: string[]; info: { lines: number } }>;
  return rows.map(({ record, info }) => ({ cells: record, row: info.lines - (record.join('').split('\n').length - 1) }));
}

const HEADER_MAP: Record<string, string> = {
  ...bankProfile.headerMap,
  trandate: 'date', transdate: 'date', trandt: 'date', txndt: 'date', postdate: 'date', entrydate: 'date', valuedt: 'date',
  details: 'narration', transactiondetails: 'narration', transactionremarks: 'narration', transactionparticulars: 'narration',
  chqno: 'referenceNo', chequenumber: 'referenceNo', chqrefno: 'referenceNo', chqrefnumber: 'referenceNo', chequerefno: 'referenceNo', refnochequeno: 'referenceNo', referencenumber: 'referenceNo',
  withdrawals: 'withdrawal', debits: 'withdrawal', dramount: 'withdrawal', deposits: 'deposit', credits: 'deposit', cramount: 'deposit', runningbalance: 'balance', closingbal: 'balance', crdr: 'drCr',
};

function columnsOf(cells: string[]): Map<Column, number> | null {
  const columns = new Map<Column, number>();
  const names = cells.map((cell) => normaliseHeader(cell.replace(/\([^)]*\)/g, '')));
  names.forEach((name, i) => {
    const column = HEADER_MAP[name] as Column | undefined;
    // The day the money counts from may stand beside the day of the entry, which is the one the period goes by.
    if (column && (!columns.has(column) || (column === 'date' && /^value/.test(names[columns.get(column)!]!)))) columns.set(column, i);
  });
  return columns.has('date') && (columns.has('amount') || (columns.has('withdrawal') && columns.has('deposit'))) ? columns : null;
}

interface Row extends Omit<StatementEntry, 'minor'> { minor: bigint | null; /** Of an amount whose direction only the balance can show. */ size: bigint }

/** The balance after an entry, when it follows from the balance before in one way only. */
function followed(row: Row, before: bigint | null): bigint | null {
  if (before === null) return null;
  const ways = (row.minor === null ? [row.size, -row.size] : [row.minor]).filter((minor) => row.balance === null || before + minor === row.balance);
  return ways.length === 1 ? ways[0]! : null;
}

function isNewestFirst(rows: Row[], opening: bigint | null): boolean {
  // The end of a page can be printed again on the next one. That says nothing about the order.
  const once = [...new Map(rows.map((row) => [[row.date, row.size, row.balance, row.reference, row.narration].join('\n'), row])).values()];
  const steps = once.slice(1).map((row, i) => row.date.localeCompare(once[i]!.date));
  if (steps.some((step) => step !== 0)) return steps.every((step) => step <= 0);
  const fits = (list: Row[]) => opening !== null && list.every((row, i) => row.balance !== null && followed(row, i === 0 ? opening : list[i - 1]!.balance) !== null);
  return once.length > 1 && !fits(once) && fits(once.toReversed());
}

export function readStatement(bytes: Buffer): StatementReading {
  const records = recordsOf(bytes);
  const header = records.findIndex(({ cells }) => columnsOf(cells));
  const columns = header < 0 ? new Map<Column, number>() : columnsOf(records[header]!.cells)!;
  const seen: SeenInStatement[] = [];
  const currencies = new Set<Currency>();
  const add = (field: StatementField, raw: string, value: string | null, row: number, unit?: Currency) => seen.push({ field, raw, value, row, ...(unit && { unit }) });

  /** A balance: overdrawn when it is marked as a debit. */
  const balanceIn = (raw: string) => {
    const read = parseMoney(raw);
    if (!read.ok) return null;
    if (read.currency) currencies.add(read.currency);
    return read.entry === 'DEBIT' ? -read.minor : read.minor;
  };
  const addBalance = (field: 'opening' | 'closing', raw: string, row: number) => {
    const minor = balanceIn(raw);
    add(field, raw, minor === null ? null : decimalText(minor), row);
  };

  function readLabel([field, label]: (typeof LABELS)[number], text: string, rest: string[], row: number): void {
    const value = [text.replace(label, '').replace(/^\s*[:=-]?\s*/, ''), ...rest].filter(Boolean).join(' ').replace(/^:\s*/, '');
    if (field === 'opening' || field === 'closing') addBalance(field, value, row);
    else if (field === 'period' || (field === 'from' && /\d\s+to\b/i.test(value))) {
      const [from = '', to = '', ...more] = value.replace(/^from\s*:?\s+/i, '').split(/\s+(?:to|-|–)\s*:?\s+|(?<=[/.-]\d{4})\s*[-–]\s*(?=\d{1,2}[/.-])/i);
      add('from', from, more.length ? null : dayIn(from), row);
      add('to', to, more.length ? null : dayIn(to), row);
    } else if (field === 'from' || field === 'to') add(field, value, dayIn(value), row);
    else if (field === 'account') add(field, value, value.replace(/[\s-]/g, '').toUpperCase() || null, row);
    else if (field === 'currency') {
      const read = parseMoney(`${value.replace(/^indian\s+/i, '')} 0`);
      add(field, value, read.ok ? read.currency : null, row);
    } else add(field, value, /^\d{1,6}$/.test(value) ? String(Number(value)) : null, row);
  }

  /** "Account No, 123, Currency, INR": each label with the cells up to the next one. */
  function readLabels(cells: string[], row: number): void {
    const filled = cells.filter(Boolean);
    let start = 0;
    const read = (end: number) => {
      const label = labelOf(filled[start]!);
      if (label) readLabel(label, filled[start]!, filled.slice(start + 1, end), row);
      start = end;
    };
    const isPeriod = labelOf(filled[0]!)?.[0] === 'period';
    /** "Account No : 123" in one cell. */
    const hasValue = (cell: string) => /[\p{L}\d]/u.test(cell.replace(labelOf(cell)?.[1] ?? /^[^:]*:/, ''));
    for (let i = 1; i < filled.length && !isPeriod; i++) {
      const isLabel = labelOf(filled[i]!) ?? (/:$|^[^:\d]*\p{L}\s*:\s*\S|^\D*\p{L}{2}\D*$/u.test(filled[i]!) && !/^[cd]r\.?$/i.test(filled[i]!) && (i + 1 < filled.length || /:/.test(filled[i]!)));
      if (isLabel && (i > start + 1 || hasValue(filled[start]!))) read(i);
    }
    read(filled.length);
  }

  let statedSums: StatementReading['statedSums'] = null;
  /** True when this line holds the headings of a summary. */
  function readSummary(i: number): boolean {
    const under = new Map(records[i]!.cells.flatMap((cell, at) => SUMMARY.filter(([, name]) => name.test(cell) && !/\d/.test(cell)).map(([what]) => [what, at] as const)));
    const next = records[i + 1];
    if (under.size < 2 || !next || records[i]!.cells.some((cell) => /\d/.test(cell))) return false;
    const at = (what: (typeof SUMMARY)[number][0]) => (under.has(what) ? next.cells[under.get(what)!] ?? '' : null);
    for (const field of ['opening', 'closing'] as const) if (at(field) !== null) addBalance(field, at(field)!, next.row);
    const [ins, outs] = [at('creditCount'), at('debitCount')];
    if (ins !== null && outs !== null) add('statedEntries', `${outs} + ${ins}`, [ins, outs].every((one) => /^\d{1,6}$/.test(one)) ? String(Number(ins) + Number(outs)) : null, next.row);
    const [credits, debits] = [at('credits'), at('debits')].map((raw) => (raw === null ? null : balanceIn(raw)));
    if (credits != null && debits != null) statedSums = { credits: credits < 0n ? -credits : credits, debits: debits < 0n ? -debits : debits };
    return true;
  }

  const rows: Row[] = [];
  const unreadableRows: number[] = [];

  /** One amount and its direction. Null: not readable. No direction: it does not say whether money came in or went out. */
  function amountIn(cell: (column: Column) => string): { minor: bigint | null; size: bigint } | null {
    const read = (['withdrawal', 'deposit', 'amount'] as const).map((column) => {
      const raw = cell(column);
      const amount = parseMoney(raw);
      if (!amount.ok) return amount.problem === 'EMPTY' ? null : 'unreadable';
      if (amount.currency) currencies.add(amount.currency);
      return amount.minor === 0n && column !== 'amount' ? null : amount; // banks print 0.00 in the column that does not apply
    });
    const filled = read.flatMap((amount, i) => (amount === null ? [] : [{ amount, i }]));
    if (filled.length !== 1 || filled[0]!.amount === 'unreadable') return null;
    const { amount: { minor, entry }, i } = filled[0] as { amount: Exclude<(typeof read)[number], null | 'unreadable'>; i: number };
    const size = minor < 0n ? -minor : minor;
    // A minus or a mark inside a debit or credit column can mean a reversal or the column itself.
    if (i < 2) return { size, minor: minor < 0n || entry ? null : i === 0 ? -minor : minor };
    const flag = parseDrCrDirection(cell('drCr'));
    if (entry && flag && entry !== flag) return null;
    const direction = entry ?? flag;
    if (minor < 0n) return direction ? null : { size, minor };
    return direction ? { size, minor: direction === 'DEBIT' ? -minor : minor } : null;
  }
  const marksBalance = columns.has('withdrawal') && columns.has('drCr') && columns.get('drCr') === columns.get('balance')! + 1;

  let summaryValues = -1;
  records.forEach(({ cells, row }, i) => {
    const first = cells.findIndex(Boolean);
    if (first < 0) return;
    if (i === header) {
      for (const cell of cells) for (const note of cell.match(/\((?:INR|USD|EUR|GBP|AED|₹|Rs\.?)\)/gi) ?? []) balanceIn(`${note.slice(1, -1)} 0`);
      return;
    }
    if (i === summaryValues) return;
    if (readSummary(i)) return void (summaryValues = i + 1);
    if (header < 0 || i < header) {
      if (cells.some(labelOf)) readLabels(cells, row);
      return;
    }
    const cell = (column: Column) => cells[columns.get(column) ?? -1]?.replace(/\s+/g, ' ') ?? '';
    const shown = cell('balance') && marksBalance ? `${cell('balance')} ${cell('drCr')}`.trim() : cell('balance');
    const date = dayIn(cell('date').replace(/\s+\d{1,2}:\d{2}(?::\d{2})?(?:\s*[ap]m)?$/i, ''));
    const label = labelOf(cell('narration')) ?? labelOf(cells[first]!);
    if (label && (label[0] === 'opening' || label[0] === 'closing')) return void addBalance(label[0], shown || cells.findLast(Boolean)!, row);
    const isEmpty = (['withdrawal', 'deposit', 'amount', 'balance'] as const).every((column) => !cell(column));
    // "To cash" and "From savings" are also what an entry can be about.
    if (label && (!date || isEmpty)) return readLabels(cells, row);
    if (!cell('date') && /^(?:grand\s+|page\s+)?total\b/i.test(cells[first]!)) return;
    // The rest of a long description, or a line of small print.
    if (!date && isEmpty) return;
    const amount = amountIn(cell);
    const balance = shown ? balanceIn(shown) : null;
    if (!date || !amount || (shown && balance === null)) unreadableRows.push(row);
    else rows.push({ row, date, ...amount, balance, reference: cell('referenceNo'), narration: cell('narration') });
  });

  const unknown: StatementReading['unknown'] = {};
  const settled = (field: StatementField): string | null => {
    const values = new Set(seen.filter((value) => value.field === field).map((value) => value.value));
    if (field === 'currency') currencies.forEach((currency) => values.add(currency));
    if (values.size === 1 && !values.has(null)) return [...values][0]!;
    unknown[field] = values.size === 0 ? 'NOT_FOUND' : values.has(null) ? 'UNREADABLE' : 'CONFLICTING';
    return null;
  };
  const minorOf = (text: string | null) => (text === null ? null : BigInt(text.replace('.', '')));
  const count = settled('statedEntries');
  const opening = minorOf(settled('opening'));

  const newestFirst = isNewestFirst(rows, opening);
  let before = opening;
  for (const row of newestFirst ? rows.toReversed() : rows) {
    if (row.minor === null && row.balance !== null) row.minor = followed(row, before);
    if (row.minor === null) unreadableRows.push(row.row);
    before = row.balance ?? (before === null || row.minor === null ? null : before + row.minor);
  }
  const entries = rows.flatMap(({ size: _, minor, ...row }) => (minor === null ? [] : [{ ...row, minor }]));
  return {
    account: settled('account'), currency: settled('currency') as Currency | null, from: settled('from'), to: settled('to'),
    opening, closing: minorOf(settled('closing')), statedEntries: count === null ? null : Number(count), statedSums,
    unknown, hasTable: header >= 0, entries, newestFirst, unreadableRows: unreadableRows.sort((a, b) => a - b), seen,
  };
}
