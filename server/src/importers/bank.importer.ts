/** Bank statement rows. A statement describes one account holder; the other side of a payment stays as it is written. */
import type Decimal from 'decimal.js';
import { cleanCell, isBlank, valueOrNull } from './cell-values.js';
import { applyMapping } from './header.js';
import { isShortened, parseDrCrDirection, parseIndianAmount, TOO_LARGE } from './normalise-amount.js';
import { extractCounterparty } from './normalise-misc.js';
import { readWhen, type DateReading } from './read-when.js';
import { hashRow, ORIGIN, type RawRecord } from './records.js';
import { NOT_CALCULATED } from './read-xlsx.js';
import type { ColumnMapping, ImportProfileDef, NormalisedTxRow } from './types.js';
import { lineKind } from './why-refused.js';

type Direction = 'DEBIT' | 'CREDIT';
export type RowResult<Row> = { row: Row; rowNumber: number; page?: number } | { error: string; rawRow: Record<string, string>; rowNumber: number; page?: number };

export interface BankOptions {
  dates?: DateReading;
  /** The one amount column holds negative numbers, so a plain one is money that came in. */
  hasMinus?: boolean;
}

function mapMode(raw: string | undefined): NormalisedTxRow['mode'] {
  if (!raw) return 'OTHER';
  const s = raw.trim().toUpperCase();
  if (s.includes('UPI')) return 'UPI';
  if (s.includes('IMPS')) return 'IMPS';
  if (s.includes('NEFT')) return 'NEFT';
  if (s.includes('RTGS')) return 'RTGS';
  if (s.includes('ATM') || s.includes('CASH')) return 'ATM';
  if (s.includes('CHQ') || s.includes('CHEQUE') || s.includes('CTS')) return 'CHEQUE';
  // "DEPOSIT" holds the letters POS and is not a card payment.
  if (s.includes('CARD') || /\bPOS\b/.test(s)) return 'CARD';
  return 'OTHER';
}

/** Why a row is no transaction. Thrown and caught below, so that each check is one line. */
class Refused extends Error {}
const refuse = (why: string): never => { throw new Refused(why); };

/** One amount cell. Null: the column does not apply to this row; banks print "0.00" or "-" there. */
function amountIn(raw: string): { value: Decimal; mark: Direction | null } | null {
  const text = cleanCell(raw);
  if (isBlank(text)) return null;
  if (text === NOT_CALCULATED) refuse('The amount is a formula whose result is not in the file');
  if (isShortened(text)) refuse(`The amount was shortened by a spreadsheet program and has lost digits: ${text}`);
  const value = parseIndianAmount(text);
  if (!value) return refuse(`The amount was not understood: ${text}`);
  if (value.abs().greaterThanOrEqualTo(TOO_LARGE)) refuse(`The amount is larger than any amount of money, so it is probably a reference number: ${text}`);
  return value.isZero() ? null : { value, mark: parseDrCrDirection(text) };
}

const opposite = (direction: Direction): Direction => (direction === 'DEBIT' ? 'CREDIT' : 'DEBIT');

function balanceIn(raw: string | undefined, mark: string, warnings: string[]): Decimal | null {
  const text = cleanCell(raw);
  if (isBlank(text)) return null;
  const value = parseIndianAmount(text);
  if (!value || value.abs().greaterThanOrEqualTo(TOO_LARGE)) {
    warnings.push(`The balance was not understood: ${text}`);
    return null;
  }
  // Overdrawn: the bank writes the sum the holder owes with Dr behind it.
  const isOwed = (parseDrCrDirection(text) ?? parseDrCrDirection(mark)) === 'DEBIT';
  return (isOwed && value.isPositive() ? value.negated() : value).toDecimalPlaces(2);
}

function transactionIn(mapped: Record<string, string>, mapping: ColumnMapping, cells: string[], { dates, hasMinus }: BankOptions) {
  const warnings: string[] = [];
  const when = readWhen(cleanCell(mapped['date']), mapping.time ? cleanCell(mapped['time']) : undefined, dates ?? { order: 'DMY' });
  if ('problem' in when) {
    const filled = cells.filter((cell) => cell.trim() !== '');
    const isText = filled.length === 1 && !/^\d/.test(filled[0]!.trim());
    return refuse(lineKind(cells) ?? (isText ? 'Only text in this row: the rest of the line above, or a remark' : when.problem));
  }
  if (when.open) warnings.push(`Day and month could be the other way round: ${when.local}`);

  const [out, came, single] = [amountIn(mapped['withdrawal'] ?? ''), amountIn(mapped['deposit'] ?? ''), amountIn(mapped['amount'] ?? '')];
  if (out && came) refuse('The row holds money out and money in at once');
  const found = out ?? came ?? single;
  if (!found) return refuse(lineKind(cells) ?? 'There is no amount in this row');

  const flag = cleanCell(mapped['drCr']);
  // Beside a column for money out and one for money in, Dr and Cr speak of the balance.
  const isOfBalance = Boolean(mapping.withdrawal && mapping.deposit);
  let direction: Direction | null = out ? 'DEBIT' : came ? 'CREDIT' : null;
  if (direction && found.mark && found.mark !== direction) refuse('The column and the mark beside the amount say different things about the direction');
  if (direction && !isOfBalance) direction = parseDrCrDirection(flag) ?? direction;
  if (!direction) {
    const stated = parseDrCrDirection(flag);
    if (stated && found.mark && stated !== found.mark) refuse('The two marks beside the amount say different things about the direction');
    direction = stated ?? found.mark ?? (found.value.isNegative() ? 'DEBIT' : hasMinus ? 'CREDIT' : null);
    if (!direction) return refuse('The row does not say whether the money came in or went out');
  } else if (found.value.isNegative()) {
    // A minus in the column for money out is a payment that was taken back.
    direction = opposite(direction);
    warnings.push('A minus stood before the amount: taken as a payment that was reversed');
  }
  const amount = found.value.abs();
  const inPaise = amount.toDecimalPlaces(2);
  if (inPaise.isZero()) refuse('There is no amount in this row');
  if (inPaise.minus(amount).abs().greaterThan('0.0001')) warnings.push(`The amount was rounded to paise: ${amount.toString()}`);
  return { when, warnings, direction, amount: inPaise, balance: balanceIn(mapped['balance'], isOfBalance ? flag : '', warnings) };
}

export async function* normaliseBankRows(
  rows: AsyncIterable<RawRecord>,
  mapping: ColumnMapping,
  profile: ImportProfileDef | null,
  options: BankOptions = {},
): AsyncIterable<RowResult<NormalisedTxRow>> {
  let count = 0;
  // Two payments can look exactly alike; the second one is not a repeat of the first.
  const seen = new Map<string, number>();
  const dates = options.dates ?? { order: profile?.dateFormat.startsWith('M') ? 'MDY' : 'DMY' };

  for await (const rawRow of rows) {
    count++;
    const origin = rawRow[ORIGIN];
    const place = { rowNumber: origin?.row ?? count, ...(origin?.page && { page: origin.page }) };
    const mapped = applyMapping(rawRow, mapping);
    let read: ReturnType<typeof transactionIn>;
    try {
      if (origin?.problem) refuse(origin.problem);
      read = transactionIn(mapped, mapping, Object.values(rawRow), { ...options, dates });
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      yield { error: error.message, rawRow, ...place };
      continue;
    }

    const narration = valueOrNull(mapped['narration']);
    const other = narration ? extractCounterparty(narration) : null;
    const hash = origin?.hash ?? hashRow(rawRow);
    const occurrence = (seen.get(hash) ?? 0) + 1;
    seen.set(hash, occurrence);

    yield {
      row: {
        direction: read.direction,
        amount: read.amount,
        occurredAtUtc: read.when.utc,
        occurredAtLocal: read.when.local,
        balanceAfter: read.balance,
        narration,
        referenceNo: valueOrNull(mapped['referenceNo']) ?? other?.upiRef ?? other?.neftRef ?? null,
        mode: mapMode(valueOrNull(mapped['mode']) ?? other?.mode),
        counterpartyRaw: valueOrNull(mapped['counterpartyName']),
        counterpartyAccount: valueOrNull(mapped['counterpartyAccount']),
        counterpartyIfsc: valueOrNull(mapped['counterpartyIfsc']),
        rawRowHash: occurrence === 1 ? hash : `${hash}:${occurrence}`,
        warnings: read.warnings,
        ...(origin && { sourceRow: origin.row }),
        ...(origin?.page && { sourcePage: origin.page }),
      },
      ...place,
    };
  }
}
