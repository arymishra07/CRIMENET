/** Days as papers write them. */
import { parseIndianDate } from '../importers/normalise-date.js';

const MONTHS: Array<[RegExp, string]> = [
  [/^(?:jan(?:uary)?|जनवरी)$/i, 'Jan'], [/^(?:feb(?:ruary)?|फ़?रवरी|फ़रवरी)$/i, 'Feb'], [/^(?:mar(?:ch)?|मार्च)$/i, 'Mar'], [/^(?:apr(?:il)?|अप्रैल|अप्रेल)$/i, 'Apr'],
  [/^(?:may|मई)$/i, 'May'], [/^(?:june?|जून)$/i, 'Jun'], [/^(?:july?|जुलाई)$/i, 'Jul'], [/^(?:aug(?:ust)?|अगस्त)$/i, 'Aug'],
  [/^(?:sept?(?:ember)?|सितंबर|सितम्बर)$/i, 'Sep'], [/^(?:oct(?:ober)?|अक्टूबर|अक्तूबर)$/i, 'Oct'], [/^(?:nov(?:ember)?|नवंबर|नवम्बर)$/i, 'Nov'], [/^(?:dec(?:ember)?|दिसंबर|दिसम्बर)$/i, 'Dec'],
];
const WORD = String.raw`[\p{L}\p{M}]{3,9}`;
/** A day with its year, or a month with its year, inside a text. */
export const DAY = String.raw`(?:\d{1,2}[./-]\d{1,2}[./-](?:\d{4}|\d{2})(?!\d)|\d{4}-\d{2}-\d{2}(?!\d)|\d{1,2}(?:st|nd|rd|th)?[\s-]${WORD}\.?,?[\s-]\s?(?:\d{4}|\d{2})(?!\d)|${WORD}\.?\s\d{1,2}(?:st|nd|rd|th)?,?\s\d{4}(?!\d))`;
export const MONTH = String.raw`${WORD}[\s,-]+\d{4}(?!\d)`;

export const plain = (text: string) => text.replace(/[०-९]/g, (digit) => String(digit.charCodeAt(0) - 0x0966));
const monthOf = (word: string) => MONTHS.find(([name]) => name.test(word.normalize('NFC')))?.[1] ?? null;

/** A day written the Indian way, as year-month-day. */
export function dayIn(text: string): string | null {
  const spelled = plain(text.trim()).replace(/(?<=^\d{1,2})(?:st|nd|rd|th)\b/i, '');
  const day = /^(\d{1,2})[\s-]+([\p{L}\p{M}]+)\.?,?[\s-]+(\d{4}|\d{2})$/u.exec(spelled) ?? null;
  const american = day ? null : /^([\p{L}\p{M}]+)\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})$/iu.exec(spelled);
  const [, number, name, year] = day ?? (american ? [american[0], american[2], american[1], american[3]] : []);
  const month = name && monthOf(name);
  if (name && !month) return null;
  const read = parseIndianDate(
    month ? `${number} ${month} ${year}` : spelled, ['dd.MM.yyyy', 'd/M/yyyy', 'd-M-yyyy', 'd.M.yyyy', 'd/M/yy', 'd-M-yy', 'd.M.yy', 'd MMM yyyy', 'd MMM yy'], undefined, 'DMY',
  );
  return read && new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(read.utc);
}

/** A month with its year, as year-month. */
export function monthIn(text: string): string | null {
  const [, name = '', year] = /^([\p{L}\p{M}]+)[\s,-]+(\d{4})$/u.exec(plain(text.trim())) ?? [];
  return monthOf(name) && dayIn(`1 ${name} ${year}`)!.slice(0, 7);
}
