/**
 * Opening balance + credits - debits against the closing balance, over one complete period.
 *
 * How a repeat is told from a second equal payment:
 * - Inside a statement the running balance decides. After a real payment it moves on; an equal row that
 *   shows the balance of the earlier one again is the same entry printed twice. Without a running balance
 *   only a shared bank reference makes two equal rows one.
 * - Between two statements, both list every entry of the days they share, so on those days their rows must
 *   be the same, one by one. They are then counted once. If they are not, nothing is decided.
 *
 * A difference counts as a contradiction only when the statement says how many entries it has and all of
 * them were read: otherwise rows that are missing could explain it.
 */
import type { FindingOutcome } from '../generated/prisma/client.js';
import type { Arithmetic, Reason } from './invoice-total.rule.js';
import { formatMoney } from './money.js';
import type { StatementEntry, StatementField, StatementReading } from './statement-reader.js';

export const STATEMENT_BALANCE_RULE = { id: 'FIN-STATEMENT-BALANCE', version: '2' };

export interface RowRef { file: number; row: number }
export interface StatementBalanceResult {
  outcome: FindingOutcome;
  reasons: Reason[];
  arithmetic: Arithmetic | null;
  /** The statement whose closing balance is checked: the one that ends last. */
  closingFile: number;
  /** Entries in the sum. */
  counted: number;
  repeated: Array<RowRef & { sameAs: RowRef }>;
  /** Rows whose running balance does not follow from the row before. */
  balanceJumps: RowRef[];
}

type Counted = StatementEntry & { file: number };

const NEEDED: Array<[StatementField, code: string, name: string]> = [
  ['account', 'ACCOUNT_UNKNOWN', 'account number'], ['currency', 'CURRENCY_UNKNOWN', 'currency'], ['from', 'PERIOD_UNKNOWN', 'start of the period'],
  ['to', 'PERIOD_UNKNOWN', 'end of the period'], ['opening', 'OPENING_UNKNOWN', 'opening balance'], ['closing', 'CLOSING_UNKNOWN', 'closing balance'],
];
const WHY = { NOT_FOUND: 'was not found', UNREADABLE: 'cannot be read for certain', CONFLICTING: 'is given in two different ways' };

const sum = (entries: StatementEntry[]) => entries.reduce((total, entry) => total + entry.minor, 0n);
const sameRow = (a: StatementEntry, b: StatementEntry) =>
  a.date === b.date && a.minor === b.minor && a.balance === b.balance && a.reference === b.reference && a.narration === b.narration;
const nextDay = (day: string) => new Date(Date.parse(day) + 86_400_000).toISOString().slice(0, 10);

/** The entries of one statement, each once, the oldest first. */
function countOnce(paper: StatementReading, file: number) {
  const counted: Counted[] = [];
  const repeated: StatementBalanceResult['repeated'] = [];
  const jumps: RowRef[] = [];
  const earlier = new Map<string, StatementEntry>();
  let balance = paper.opening;
  for (const entry of paper.newestFirst ? paper.entries.toReversed() : paper.entries) {
    const key = JSON.stringify([entry.date, String(entry.minor), String(entry.balance), entry.reference, entry.narration]);
    const before = earlier.get(key);
    const follows = balance !== null && balance + entry.minor === entry.balance;
    if (before && (entry.balance === null ? /\d{6}/.test(entry.reference) : !follows)) {
      repeated.push({ file, row: entry.row, sameAs: { file, row: before.row } });
      continue;
    }
    if (entry.balance !== null && balance !== null && !follows) jumps.push({ file, row: entry.row });
    balance = entry.balance ?? (balance === null ? null : balance + entry.minor);
    earlier.set(key, entry);
    counted.push({ ...entry, file });
  }
  const linked = counted.length > 0 && jumps.length === 0 && balance === paper.closing && counted.every((entry) => entry.balance !== null);
  return { counted, repeated, jumps, linked };
}

function reasonsOf(paper: StatementReading, file: number, once: ReturnType<typeof countOnce>): Reason[] {
  if (!paper.hasTable) return [{ code: 'NO_TABLE', file, text: 'No table of entries was found in this file.' }];
  const rows = (numbers: number[]) => `${numbers.length === 1 ? 'row' : 'rows'} ${numbers.slice(0, 10).join(', ')}${numbers.length > 10 ? ' and more' : ''}`;
  const reasons: Reason[] = NEEDED.flatMap(([field, code, name]) =>
    (paper.unknown[field] ? [{ code, file, text: `The ${name} ${WHY[paper.unknown[field]]}.` }] : []));
  if (paper.unreadableRows.length) reasons.push({ code: 'ROWS_UNREADABLE', file, text: `The date, amount or direction cannot be read for certain in ${rows(paper.unreadableRows)}.` });
  const { from, to } = paper;
  const outside = from && to ? paper.entries.filter(({ date }) => date < from || date > to).map(({ row }) => row) : [];
  if (outside.length) reasons.push({ code: 'ENTRY_OUTSIDE_PERIOD', file, text: `The period of the statement does not include ${rows(outside)}.` });
  if (reasons.length) return reasons;

  if (paper.unknown.statedEntries && paper.unknown.statedEntries !== 'NOT_FOUND') {
    return [{ code: 'ENTRY_COUNT_UNKNOWN', file, text: `The number of entries ${WHY[paper.unknown.statedEntries]}.` }];
  }
  const { statedSums } = paper;
  if (statedSums && (statedSums.credits !== sum(once.counted.filter(({ minor }) => minor > 0n)) || statedSums.debits !== -sum(once.counted.filter(({ minor }) => minor < 0n)))) {
    return [{ code: 'COMPLETENESS_SUMS', file, text: 'The sums of debits and credits that the statement gives are not the sums of the entries that were read.' }];
  }
  if (paper.statedEntries !== null) {
    return paper.statedEntries === once.counted.length ? [] : [{
      code: 'ENTRY_COUNT_DIFFERENT', file, text: `The statement says it has ${paper.statedEntries} entries, but ${once.counted.length} were read.`,
    }];
  }
  return once.linked ? [] : [{
    code: 'COMPLETENESS_NOT_SHOWN', file,
    text: once.jumps.length
      ? `Entries may be missing: the running balance does not follow at ${rows(once.jumps.map(({ row }) => row))}.`
      : 'Entries may be missing: the running balance does not lead to the closing balance, and the statement does not say how many entries it has.',
  }];
}

export function reconcile(papers: StatementReading[]): StatementBalanceResult {
  const parts = papers.map((paper, file) => ({ paper, file, once: countOnce(paper, file) }));
  const reasons = parts.flatMap(({ paper, file, once }) => reasonsOf(paper, file, once));
  for (const [field, code, name] of [['account', 'ACCOUNT_DIFFERENT', 'account'], ['currency', 'CURRENCY_DIFFERENT', 'currency']] as const) {
    if (new Set(papers.flatMap((paper) => paper[field] ?? [])).size > 1) reasons.push({ code, text: `The statements are not of the same ${name}.` });
  }
  const balanceJumps = parts.flatMap(({ once }) => once.jumps);
  const repeated = parts.flatMap(({ once }) => once.repeated);
  const comparable = papers.every(({ from, to, opening, closing, currency }) => from && to && opening !== null && closing !== null && currency === papers[0]!.currency);
  let closingFile = 0;
  const undecided = (counted = 0, arithmetic: Arithmetic | null = null): StatementBalanceResult =>
    ({ outcome: 'INCONCLUSIVE', reasons, arithmetic, closingFile, counted, repeated, balanceJumps });
  if (!comparable || reasons.some(({ code }) => code === 'ACCOUNT_DIFFERENT')) return undecided();

  const [first, ...others] = parts.sort((a, b) => a.paper.from!.localeCompare(b.paper.from!) || a.paper.to!.localeCompare(b.paper.to!) || a.file - b.file);
  const { opening, currency } = first!.paper as { opening: bigint; currency: NonNullable<StatementReading['currency']> };
  let entries = first!.once.counted;
  let last = first!.paper;
  closingFile = first!.file;
  for (const { paper, file, once } of others) {
    if (paper.from! > nextDay(last.to!)) {
      reasons.push({ code: 'PERIOD_GAP', text: `No statement covers the days from ${nextDay(last.to!)} to the day before ${paper.from}.` });
      return undecided();
    }
    const end = paper.to! < last.to! ? paper.to! : last.to!;
    const shared = (list: Counted[]) => list.filter(({ date }) => date >= paper.from! && date <= end);
    const [have, again] = [shared(entries), shared(once.counted)];
    if (have.length !== again.length || have.some((entry, i) => !sameRow(entry, again[i]!))) {
      reasons.push({ code: 'OVERLAP_DIFFERENT', text: `Two statements cover the days ${paper.from} to ${end} and do not list the same entries for them.` });
      return undecided();
    }
    repeated.push(...again.map((entry, i) => ({ file: entry.file, row: entry.row, sameAs: { file: have[i]!.file, row: have[i]!.row } })));
    const joined = [...entries, ...once.counted.filter(({ date }) => date > end)];
    const until = (day: (date: string) => boolean) => opening + sum(joined.filter(({ date }) => day(date)));
    const inner = paper.to! < last.to! ? paper : last; // the one that ends first; the other gives the final balance
    if (until((date) => date < paper.from!) !== paper.opening || until((date) => date <= inner.to!) !== inner.closing) {
      reasons.push({ code: 'STATEMENTS_DO_NOT_CONNECT', text: 'The balance at the end of one statement is not the balance the next one starts from.' });
      return undecided();
    }
    entries = joined;
    if (paper.to! >= last.to!) [last, closingFile] = [paper, file];
  }

  const credits = sum(entries.filter(({ minor }) => minor > 0n));
  const debits = -sum(entries.filter(({ minor }) => minor < 0n));
  const computed = opening + credits - debits;
  const show = (label: string, minor: bigint) => ({ label, minor: String(minor), currency, text: formatMoney({ minor, currency }) });
  const [start, plus, minus, result] = [show('Opening balance', opening), show('Credits', credits), show('Debits', debits), show('', computed)];
  const arithmetic: Arithmetic = {
    amounts: [start, plus, minus],
    operation: `${start.text} + ${plus.text} - ${minus.text} = ${result.text}`,
    stated: show('Closing balance', last.closing!),
    difference: show('Closing balance less this sum', last.closing! - computed),
  };
  if (reasons.length) return undecided(entries.length, arithmetic);
  return { outcome: computed === last.closing ? 'SUPPORTED' : 'CONTRADICTED', reasons, arithmetic, closingFile, counted: entries.length, repeated, balanceJumps };
}
