/**
 * A second look at text that has been masked: can a protected name or number still be made out, written in
 * a way the mask does not match? A find is never repaired here. The text stays out of whatever is handed out.
 */
import { plainDigits } from '../parsers/pdf/typed-values.js';

/** A name written into a longer word is looked for from this many letters on; shorter ones stand in many other words. */
const MIN_INSIDE = 5;
/** What the mask puts in the place of a name or number. */
export const LABELS = /\[Protected (?:person \d+|number)\]/g;

const plain = (text: string) => plainDigits(text.normalize('NFKC')).replace(/\p{Cf}/gu, '').toLowerCase();
const char = (point: number, asIs: string) => (point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : asIs);

/** The text as it is, and as it reads once the usual ways of writing letters as codes are undone. */
export function readings(text: string): string[] {
  const uncoded = text
    .replace(/\\(?:u([0-9a-f]{4})|[nrt])/gi, (all, code?: string) => (code ? char(parseInt(code, 16), all) : ' '))
    .replace(/&#(?:x([0-9a-f]{1,6})|(\d{1,7}));/gi, (all, hex?: string, dec?: string) => char(hex ? parseInt(hex, 16) : Number(dec), all))
    .replace(/(?:%[0-9a-f]{2})+/gi, (all) => {
      try {
        return decodeURIComponent(all);
      } catch {
        return all;
      }
    })
    .replace(/\b\d(?:\.\d+)?e\+?\d{1,2}\b/gi, (all) => (Number.isSafeInteger(Number(all)) ? String(Number(all)) : all));
  return [...new Set([text, uncoded])].map(plain);
}

const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
/** The letters of a term with up to four other signs between any two of them. */
const apart = (term: string) => [...term.replace(/[^\p{L}\p{M}\p{N}]/gu, '')].map(escape).join('[^\\p{L}\\p{M}\\p{N}]{0,4}');

export function stillNamed(names: string[], numbers: string[]): (text: string) => boolean {
  const terms = [...new Set(names.map(plain))];
  const found = [
    ...terms.map((term) => (term.replace(/[^\p{L}\p{M}\p{N}]/gu, '').length >= MIN_INSIDE ? apart(term) : `(?<![\\p{L}\\p{M}])${apart(term)}(?![\\p{L}\\p{M}])`)),
    ...new Set(numbers.map((number) => apart(plain(number)))),
  ];
  if (found.length === 0) return () => false;
  const pattern = new RegExp(found.join('|'), 'u');
  return (text) => readings(text.replace(LABELS, ' ')).some((reading) => pattern.test(reading));
}
