/**
 * Whether two files look like copies of each other. The answer only makes a proposal for an officer.
 *
 * Two papers on one form share most of their words, so the numbers in them (sums, dates, references)
 * have to agree too. The limits are rules of thumb that were not measured on real files.
 *
 * Two receipts of one form differ in little more than their number, date and period. These are compared
 * by the label in front of them, and another value there makes two papers of it. One misread sign in a
 * scan does not.
 */
import { distance } from 'fastest-levenshtein';
import { DAY, dayIn, MONTH, monthIn } from '../finance/day.js';

const RUN = 3;
/** Shorter texts say too little. */
const FEWEST_WORDS = 50;
const SAME_WORDING = 0.6;
const SAME_NUMBERS = 0.5;
/** Without numbers to go by, the wording has to be almost the same. */
const FEWEST_NUMBERS = 3;
const SAME_WORDING_ALONE = 0.9;
/** Of the 256 bits of a picture fingerprint. Unrelated pictures differ in about half. */
const DIFFERENT_BITS = 26;
const NAMED = 5;

export interface TextPrint {
  words: number;
  runs: Set<string>;
  /** Values with a digit in them and at least three characters, with how each is written. */
  numbers: Map<string, string>;
  vocabulary: Set<string>;
  /** The numbers of documents, and the days and months, by the label in front of them and in their order. */
  documents: Map<string, string[]>;
  days: Map<string, string[]>;
}
export interface Contents { text: TextPrint; picture: string | null }
export interface Likeness {
  how: 'TEXT' | 'PICTURE';
  /** Word for word the same. */
  same: boolean;
  onlyInFirst: string[];
  onlyInSecond: string[];
  /** To pick the closest of many. Never shown: it is no measure of anything. */
  closeness: number;
}

const WORD = /\p{N}+(?:,\p{N}{2,3})+(?!\p{N})|[\p{L}\p{M}\p{N}]+/gu;
const asciiDigits = (text: string) => text.replace(/[०-९]/g, (digit) => String(digit.charCodeAt(0) - 0x0966));

const DOCUMENT = /(?<![\p{L}\p{M}])(receipt|invoice|bill|voucher|memo|challan|slip|certificate|policy|ticket|order|cheque|रसीद|बीजक|बिल|चालान)\s*(?:(?:no|number|num|serial|संख्या|सं|क्रमांक|नंबर|नं)(?![\p{L}\p{M}]))?[\s.:#-]*(?=[^\s,;।]*\d)([\p{L}\d][^\s,;।]*)/giu;
const WHEN = new RegExp(String.raw`((?:[^\s\d]+\s+){0,3}?)([^\s\d]+)\s+(${DAY}|${MONTH})`, 'giu');
/** Days that belong to a print or a scan and not to the paper. */
const OF_THE_PRINT = /print|generat|download|scan|copied|छाप|मुद्रण/i;

function byLabel(found: Array<[label: string, value: string | null]>): Map<string, string[]> {
  const values = new Map<string, string[]>();
  for (const [label, value] of found) if (value) values.set(label, [...(values.get(label) ?? []), value]);
  return values;
}

export function textPrint(text: string): TextPrint {
  const plain = asciiDigits(text.normalize('NFKC'));
  const written = plain.match(WORD) ?? [];
  const words = written.map((word) => word.toLowerCase().replaceAll(',', ''));
  const runs = new Set<string>();
  for (let i = 0; i + RUN <= words.length; i++) runs.add(words.slice(i, i + RUN).join(' '));
  const numbers = new Map(words.flatMap((word, i) => (word.length >= 3 && /\p{N}/u.test(word) ? [[word, written[i]!] as const] : [])));
  const line = plain.replace(/\s+/g, ' ');
  const days = [...line.matchAll(WHEN)].filter(([, before, label]) => !OF_THE_PRINT.test(before! + label));
  return {
    words: words.length, runs, numbers, vocabulary: new Set(words),
    documents: byLabel([...line.matchAll(DOCUMENT)].map(([, label, number]) => [label!.toLowerCase(), dayIn(number!) ? null : number!.toUpperCase().replace(/[^\p{L}\d]/gu, '')])),
    days: byLabel(days.map(([, , label, day]) => [label!.toLowerCase().replace(/[^\p{L}\p{M}]/gu, ''), dayIn(day!) ?? monthIn(day!)])),
  };
}

export const hasEnoughText = (text: TextPrint) => text.words >= FEWEST_WORDS;

type Keyed = Pick<Set<string>, 'size' | 'has'> & { keys(): Iterable<string> };
/** The part of all entries that is in both. */
function overlap(a: Keyed, b: Keyed): number {
  let shared = 0;
  for (const key of a.keys()) if (b.has(key)) shared++;
  return shared / (a.size + b.size - shared || 1);
}
const onlyIn = (a: TextPrint, b: TextPrint) => [...a.numbers].filter(([key]) => !b.numbers.has(key)).map(([, written]) => written).slice(0, NAMED);

/** Values that stand under the same labels in both and are not the same. */
function differences(a: Map<string, string[]>, b: Map<string, string[]>): Array<[string, string]> {
  return [...a].flatMap(([label, mine]) => {
    const theirs = b.get(label) ?? [];
    return theirs.length === mine.length ? mine.flatMap((value, i): Array<[string, string]> => (value === theirs[i] ? [] : [[value, theirs[i]!]])) : [];
  });
}
/** Words that are almost one of the other text's words: what a scan makes of them. */
function readFromPicture(a: TextPrint, b: TextPrint): boolean {
  const own = (one: TextPrint, other: TextPrint) => [...one.vocabulary].filter((word) => word.length > 3 && !other.vocabulary.has(word) && !one.numbers.has(word)).slice(0, 100);
  const others = own(b, a);
  return own(a, b).some((word) => others.some((other) => distance(word, other) <= 2 && !(monthIn(`${word} 2000`) && monthIn(`${other} 2000`))));
}
/** Two papers of one form: another number, or another day or month, under the same label. */
function twoOfOneForm(a: TextPrint, b: TextPrint): boolean {
  const scanned = readFromPicture(a, b);
  const real = (found: Array<[string, string]>) => found.filter(([mine, theirs]) => !(scanned && mine.length === theirs.length && distance(mine, theirs) === 1));
  const [documents, days] = [differences(a.documents, b.documents), real(differences(a.days, b.days))];
  if (real(documents).length > 0) return true;
  // One number and a single other date is one paper that somebody changed, and an officer has to see it.
  const sameNumber = documents.length === 0 && [...a.documents.keys()].some((label) => b.documents.has(label));
  return days.length > (sameNumber ? 1 : 0);
}

function textLikeness(a: TextPrint, b: TextPrint): Likeness | null {
  const wording = overlap(a.runs, b.runs);
  const numbers = overlap(a.numbers, b.numbers);
  const few = Math.max(a.numbers.size, b.numbers.size) < FEWEST_NUMBERS;
  if (few ? wording < SAME_WORDING_ALONE : wording < SAME_WORDING || numbers < SAME_NUMBERS) return null;
  if (twoOfOneForm(a, b)) return null;
  return {
    how: 'TEXT', same: wording === 1 && a.words === b.words, onlyInFirst: onlyIn(a, b), onlyInSecond: onlyIn(b, a),
    closeness: few ? wording : (wording + numbers) / 2,
  };
}

function pictureLikeness(a: string, b: string): Likeness | null {
  let bits = BigInt(`0x${a}`) ^ BigInt(`0x${b}`);
  let different = 0;
  for (; bits > 0n; bits &= bits - 1n) different++;
  if (different > DIFFERENT_BITS) return null;
  return { how: 'PICTURE', same: false, onlyInFirst: [], onlyInSecond: [], closeness: 1 - different / 256 };
}

export function likeness(a: Contents, b: Contents): Likeness | null {
  // Pages of one form look alike, so where both carry text, what is written on them decides.
  if (hasEnoughText(a.text) && hasEnoughText(b.text)) return textLikeness(a.text, b.text);
  return a.picture && b.picture ? pictureLikeness(a.picture, b.picture) : null;
}
