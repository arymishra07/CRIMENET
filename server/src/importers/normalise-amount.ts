// Indian amount normalisation.
// Handles: lakh grouping (1,25,000.00), "Rs.", "INR" and ₹, "500/-", "+500", "500.00-",
// parentheses for negatives, Dr/Cr before or after the number.
// Uses decimal.js -- never parseFloat.
import Decimal from 'decimal.js';

// Configure Decimal for financial precision.
Decimal.set({ precision: 20, rounding: Decimal.ROUND_HALF_EVEN });

/** The database keeps twelve digits before the point. A longer number is a reference in the wrong column. */
export const TOO_LARGE = new Decimal(1_000_000_000_000);

const MARK = /(?:\(?\s*(?:dr|cr)\.?\s*\)?)/i;
const AFTER = new RegExp(`\\s*${MARK.source}$`, 'i');
const BEFORE = new RegExp(`^${MARK.source}\\s*(?=[\\d₹(+-])`, 'i');

/** Excel shows a long number this way, and a file saved from that view has lost its digits. */
export const isShortened = (raw: string) => /^[\s'"]*\d(?:\.\d+)?E[+-]?\d+\s*$/i.test(raw);

export function parseIndianAmount(raw: string): Decimal | null {
  if (!raw || raw.trim() === '' || isShortened(raw)) return null;
  // Dr and Cr are taken off here: which way the money went is the caller's to say.
  let s = raw.replace(/[\u00a0\u2007\u2009\u202f]/g, ' ').replace(/[\u2212\u2013]/g, '-').trim().replace(AFTER, '').replace(BEFORE, '').trim();

  let negative = false;
  if (s.startsWith('(') && s.endsWith(')')) {
    negative = true;
    s = s.slice(1, -1).trim();
  }
  s = s.replace(/^([+-]?)\s*(?:Rs\.?|INR|[₹$€£¥])\s*/i, '$1').replace(/\s*(?:\/[-=]|INR|₹)$/i, '').trim();
  if (/^[^-].*-$/.test(s)) s = `-${s.slice(0, -1).trim()}`;
  s = s.replace(/^\+\s*/, '').replace(/^-\s+/, '-');

  // Groups as in 1,25,000.00 or 125,000.00. "12,50" could be twelve and a half as well as 1250, so it is no amount.
  if (s.includes(',') && !/^-?\d{1,3}(?:,\d{2,3})*,\d{3}(?:\.\d+)?$/.test(s)) return null;
  s = s.replace(/,/g, '');
  if (!/^-?(?:\d+(?:\.\d*)?|\.\d+)$/.test(s)) return null;
  const amount = new Decimal(s);
  return negative ? amount.negated() : amount;
}

// Which way the money went: a Dr/Cr flag, a word, or a suffix on the amount.
export function parseDrCrDirection(raw: string): 'DEBIT' | 'CREDIT' | null {
  const s = raw.trim().toUpperCase().replace(/^\(?\s*(DR|CR)\b\.?\s*\)?\s*([\d₹(+-].*)$/, '$2 $1').replace(/[.)\s]+$/, '').replace(/\(\s*(?=(?:DR|CR)$)/, ' ');
  if (/(^|[\d\s)])(DR|D|DB|DEBIT|WDL|WITHDRAWAL)$/.test(s)) return 'DEBIT';
  if (/(^|[\d\s)])(CR|C|CREDIT|DEP|DEPOSIT)$/.test(s)) return 'CREDIT';
  return null;
}
