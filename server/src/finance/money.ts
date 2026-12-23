/**
 * Exact money: whole minor units (paise, cents) in a bigint, never a floating-point number. An amount
 * that can be read in two ways is unknown, with the reason.
 */
import { amountInWords, scaleOf } from './amount-words.js';

export const CURRENCIES = ['INR', 'USD', 'EUR', 'GBP', 'AED'] as const; // all with two decimal places
export type Currency = (typeof CURRENCIES)[number];
export interface Money { minor: bigint; currency: Currency }

export type AmountProblem = 'EMPTY' | 'NOT_AN_AMOUNT' | 'SEPARATOR_UNCLEAR' | 'GROUPING_WRONG' | 'SIGN_UNCLEAR' | 'CURRENCY_UNCLEAR' | 'WORDS_DIFFERENT';
export type ReadAmount =
  | { ok: true; minor: bigint; /** Null: none is written. */ currency: Currency | null; entry: 'CREDIT' | 'DEBIT' | null; /** Only for sums in lakh or crore, which may be rounded: what one more in the last place adds. */ step?: bigint }
  | { ok: false; problem: AmountProblem };

/** A plain dollar sign is used by many countries, so it names none. */
const SYMBOLS: Array<[RegExp, Currency | null]> = [
  [/₹|rs\.?|inr|रुपये|रु\.?|rupees/, 'INR'], [/usd|us\$/, 'USD'], [/eur|€/, 'EUR'], [/gbp|£/, 'GBP'], [/aed/, 'AED'], [/\$/, null],
];
const ENTRIES: Array<[RegExp, 'CREDIT' | 'DEBIT']> = [[/cr\.?|credit|जमा/, 'CREDIT'], [/dr\.?|debit|नामे/, 'DEBIT']];
const atEdges = <T>([pattern, meaning]: [RegExp, T]): [RegExp, T] => [
  new RegExp(`^(?:${pattern.source})(?![\\p{L}\\p{M}])\\s*|\\s*(?<![\\p{L}\\p{M}])(?:${pattern.source})$`, 'iu'), meaning,
];
const CURRENCY_MARKS = SYMBOLS.map(atEdges);
const ENTRY_MARKS = ENTRIES.map(atEdges);

const DIGIT_ZEROS = [0x30, 0x0966, 0x0ae6]; // plain, Hindi, Gujarati

/** Digits of one script as 0 to 9. Null when scripts are mixed inside the number. */
function plainDigits(text: string): string | null {
  const used = new Set<number>();
  const plain = text.replace(/[0-9०-९૦-૯]/g, (digit) => {
    const zero = DIGIT_ZEROS.findLast((start) => digit.charCodeAt(0) >= start)!;
    used.add(zero);
    return String(digit.charCodeAt(0) - zero);
  });
  return used.size > 1 ? null : plain;
}

const PLAIN = /^(?:0|[1-9]\d*)$/;
const INDIAN = /^[1-9]\d?(?:,\d{2})*,\d{3}$/;
const WESTERN = /^[1-9]\d{0,2}(?:,\d{3})+$/;

/** "1 25 000.00". Two groups alone can be two numbers beside each other, so they need a currency or paise. */
const SPACED = /^[1-9]\d?(?: \d{2})* \d{3}$|^[1-9]\d{0,2}(?: \d{3})+$/;
/** "1.25 lakh", "1 crore 25 lakh". */
const SCALED = /^([\d.,]*\d) ([\p{L}\p{M}]+)(?: (\d{1,3}) ([\p{L}\p{M}]+))?$/u;
/** The same sum in words behind the figures: "(Rupees eighty five thousand only)". */
const IN_WORDS = /^(.*\d.*?)\s*\(([\p{L}\p{M}.,/-]+ [\p{L}\p{M}.,/ -]+)\)$/u;

const no = (problem: AmountProblem): ReadAmount => ({ ok: false, problem });

function wholeOf(text: string, sure: boolean): bigint | null {
  if (SPACED.test(text) && (sure || text.split(' ').length > 2)) return BigInt(text.replaceAll(' ', ''));
  return [PLAIN, INDIAN, WESTERN].some((form) => form.test(text)) ? BigInt(text.replaceAll(',', '')) : null;
}

/** A number of lakh or crore in minor units. */
function scaled(text: string): { size: bigint; step: bigint } | AmountProblem | null {
  const [, number = '', unit = '', more, lower = ''] = SCALED.exec(text) ?? [];
  const scale = scaleOf(unit);
  if (!scale) return null;
  const [whole = '', part = '', ...rest] = number.split('.');
  const [amount, one] = [wholeOf(whole, false), scale * 100n];
  if (amount === null) return 'GROUPING_WRONG';
  if (rest.length > 0 || part.includes(',') || one % 10n ** BigInt(part.length) !== 0n) return 'SEPARATOR_UNCLEAR';
  const step = one / 10n ** BigInt(part.length);
  if (more === undefined) return { size: amount * one + BigInt(part || '0') * step, step };
  const below = scaleOf(lower);
  if (!below || below >= scale || part || BigInt(more) * below >= scale) return 'NOT_AN_AMOUNT';
  return { size: amount * one + BigInt(more) * below * 100n, step: below * 100n };
}

export function parseMoney(raw: string): ReadAmount {
  const text = plainDigits(raw.normalize('NFC').replace(/[\u200b-\u200d\ufeff]/g, '').replace(/\s+/g, ' ').trim());
  if (text === null || text.length > 200) return no('NOT_AN_AMOUNT');
  if (/^[-−–—]?$/.test(text)) return no('EMPTY');
  const [, figures, words] = IN_WORDS.exec(text) ?? [];
  if (figures) {
    const [read, spoken] = [parseMoney(figures), amountInWords(words!)];
    const isNumber = spoken !== null || /rupee|रुप|रूप|\brs\b|\binr\b/i.test(words!);
    if (!read.ok) return read;
    return !isNumber ? no('NOT_AN_AMOUNT') : spoken === (read.minor < 0n ? -read.minor : read.minor) ? read : no('WORDS_DIFFERENT');
  }

  let rest = text.replace(/\s*(?:\/[-−–]\s*)?(?:only|मात्र)\.?$/i, '').replace(/\s*\/[-−–]$/, '');
  const currencies: Array<Currency | null> = [];
  const entries: Array<'CREDIT' | 'DEBIT'> = [];
  let minuses = 0;
  /** Takes the marks off from outside to inside until only the number is left. */
  for (let before = ''; before !== rest; ) {
    before = rest;
    if (/^\([-−]\)/.test(rest)) (minuses++, (rest = rest.slice(3).trim()));
    if (/^\(.*\)$/.test(rest)) (minuses++, (rest = rest.slice(1, -1).trim()));
    if (/^[-−](?! )/.test(rest)) (minuses++, (rest = rest.slice(1)));
    // Behind paise it is a minus. Behind a whole number it can also be the "-" of "500/-".
    if (/\.\d{2} ?[-−]$/.test(rest)) (minuses++, (rest = rest.slice(0, -1).trim()));
    for (const [mark, currency] of CURRENCY_MARKS) if (mark.test(rest)) (currencies.push(currency), (rest = rest.replace(mark, '')));
    for (const [mark, entry] of ENTRY_MARKS) if (mark.test(rest)) (entries.push(entry), (rest = rest.replace(mark, '')));
  }
  if (/^[-−]|\d[-−]$/.test(rest) || minuses + entries.length > 1) return no('SIGN_UNCLEAR');
  if (new Set(currencies).size > 1) return no('CURRENCY_UNCLEAR');
  const read = (size: bigint, step?: bigint): ReadAmount =>
    ({ ok: true, minor: minuses ? -size : size, currency: currencies[0] ?? null, entry: entries[0] ?? null, ...(step && { step }) });

  const large = scaled(rest);
  if (large) return typeof large === 'string' ? no(large) : read(large.size, large.step);
  rest = rest.replace(/(?<=\d)-00$/, '.00');
  if (!/^[\d., ]*\d$/.test(rest)) return no('NOT_AN_AMOUNT');
  const [whole = '', cents = '', ...more] = rest.split('.');
  // "85.000" is 85 to one reader and 85 thousand to another.
  if (more.length > 0 || cents.length > 2 || cents.includes(',')) return no('SEPARATOR_UNCLEAR');
  const amount = wholeOf(whole, currencies.length > 0 || cents.length === 2);
  if (amount === null) return no(rest.includes(' ') ? 'NOT_AN_AMOUNT' : 'GROUPING_WRONG');
  return read(amount * 100n + BigInt(cents.padEnd(2, '0')));
}

const parts = (minor: bigint) => {
  const size = String(minor < 0n ? -minor : minor).padStart(3, '0');
  return { sign: minor < 0n ? '-' : '', whole: size.slice(0, -2), cents: size.slice(-2) };
};

/** For storage: exact, always two places, no grouping. */
export function decimalText(minor: bigint): string {
  const { sign, whole, cents } = parts(minor);
  return `${sign}${whole}.${cents}`;
}

/** For people: "INR 1,23,456.00". */
export function formatMoney({ minor, currency }: Money): string {
  const { sign, whole, cents } = parts(minor);
  const lead = whole.slice(0, -3).replace(/\B(?=(\d{2})+$)/g, ',');
  return `${currency} ${sign}${lead ? `${lead},` : ''}${whole.slice(-3)}.${cents}`;
}

/** To a whole rupee, dollar and so on; a half goes away from zero. */
export function roundToWhole(minor: bigint): bigint {
  const size = ((minor < 0n ? -minor : minor) + 50n) / 100n * 100n;
  return minor < 0n ? -size : size;
}
