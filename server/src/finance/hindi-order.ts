/**
 * Many PDFs hold Hindi in the order its signs are drawn: the short i before its consonant, the r above a syllable
 * behind it. Such text is put into reading order, but only when the paper holds a word that can be nothing else.
 */
import type { PageWords } from './document-reader.js';

const CONSONANT = '[\u0915-\u0939\u0958-\u095f]\u093c?';
const CLUSTER = `(?:${CONSONANT}\u094d)*${CONSONANT}`;
const R = '\u0930\u094d';
const SIGN = '[\u093e-\u094c]';
/** No word starts with a short i or a half r, ends in a half r, or has two vowel signs on one consonant. */
const IMPOSSIBLE = new RegExp(`(?:^|[^\u0900-\u097f]|[\u0901\u0902])(?:\u093f|${R})|${SIGN}{2}|${R}(?![\u0900-\u097f])`, 'u');

const SHORT_I = new RegExp(`\u093f(${CLUSTER})`, 'gu');
const HALF_R = new RegExp(`(${CLUSTER}${SIGN}*[\u0901\u0902]?)${R}`, 'gu');
const turned = (word: string) => word.replace(SHORT_I, '$1\u093f').replace(HALF_R, `${R}$1`);

/** What one word shows: it is a word only when turned, only as it stands, or both ways. */
function shown(word: string): 'drawn' | 'read' | 'either' | null {
  const other = turned(word);
  const [asItStands, asTurned] = [!IMPOSSIBLE.test(word), !IMPOSSIBLE.test(other)];
  if (asItStands && new RegExp(`${CONSONANT}\u093f(?!${CONSONANT})`, 'u').test(word)) return 'read'; // drawn, a consonant would stand behind the i
  if (other === word || (!asItStands && !asTurned)) return null;
  return asItStands ? (asTurned ? 'either' : 'read') : 'drawn';
}

function orderOf(pages: PageWords[]): 'drawn' | 'read' | null {
  const found = new Set(pages.flatMap((page) => page.words.map(({ text }) => shown(text.normalize('NFC')))));
  return found.has('drawn') === found.has('read') ? null : found.has('drawn') ? 'drawn' : 'read';
}

/** Hindi in reading order. `isUnclear`: whether the letters of a text could also be those of another word. */
export function inReadingOrder(given: PageWords[]): { pages: PageWords[]; isUnclear: (text: string) => boolean } {
  const order = orderOf(given);
  return {
    pages: order !== 'drawn' ? given : given.map((page) => ({ ...page, words: page.words.map((word) => ({ ...word, text: turned(word.text.normalize('NFC')) })) })),
    isUnclear: (text) => order === null && text.split(' ').some((word) => ['either', 'drawn'].includes(shown(word) ?? '')),
  };
}
