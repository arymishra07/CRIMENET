/**
 * The names of protected people in spellings that are not on record. A word with the sound of a name is taken
 * for the name and masked. A word that only comes near it is never masked, because it may name somebody else:
 * it is reported, and the text around it stays out of whatever is handed out.
 */
import { soundsIn, spellingKey, type SpellingKey } from '../entity-resolution/spelling-key.js';
import { ORDINARY_WORDS } from './ordinary-words.js';
import { LABELS } from './still-named.js';

/** Raised when other words are found by the same names. */
export const SPELLING_RULES = 1;

const WORD = /[\p{L}\p{M}\u200c\u200d]+/gu;
const WORD_OR_LABEL = new RegExp(`${LABELS.source}|${WORD.source}`, 'gu');
/** Sounds of the shortest name that is looked for in other spellings. */
const SHORTEST = 3;
/** From here on the sound of a whole word is taken for the name even where a breath or a silent a differs. */
const LONG = 6;
/** Words set behind a name without a space: Maniben, Rameshbhai. */
const ENDINGS = /(?:behen|behn|bahen|ben|bhai|bai|bibi|devi|kumari|ji|बेन|बहन|भाई|बाई|बीबी|देवी|कुमारी|जी)$/iu;
/** Written before so many names that they say nothing about one person. */
const TOO_COMMON = /^(?:m[ou]ha?m+[ae]d|mohd|md|मो|मोहम्मद|मुहम्मद|मोहम्मद|मौहम्मद)$/iu;

const soft = (key: string) => key.replace(/[KGCJTDBS]/g, (sound) => sound.toLowerCase()).replace(/E/g, 'e').replace(/O/g, 'o');

/** How unlike two sounds are. Pairs that are not listed are never one sound spelled in two ways. */
const NEAR: Record<string, number> = {
  kK: 0.25, gG: 0.25, cC: 0.25, jJ: 0.25, tT: 0.25, dD: 0.25, bB: 0.25, sS: 0.25, eE: 0.25, oO: 0.25,
  bv: 0.5, dr: 0.5, jy: 0.5, mn: 0.75, ae: 0.5, ei: 0.5, ou: 0.5, ao: 0.5, au: 0.5, aE: 0.75, aO: 0.75, ai: 0.75, Ei: 0.75, Ou: 0.75,
};
for (const [pair, cost] of Object.entries(NEAR)) NEAR[pair[1]! + pair[0]!] = cost;
/** In Hindi letters a, e and o are never written for one another by habit; long and short i and u are one sound already. */
const NOT_IN_HINDI = new Set(['ae', 'ea', 'ao', 'oa', 'au', 'ua', 'ai', 'ia', 'aE', 'Ea', 'aO', 'Oa']);
const SLIP = 1.25;

const isVowel = (sound: string | undefined) => sound !== undefined && 'aeEioOu'.includes(sound);

/** What it costs to leave out the sound at a place of a key. */
function leftOutCost(key: string, at: number): number {
  const sound = key[at]!;
  if (sound === 'h') return 0.5;
  if (sound === 'a') return at === 0 ? SLIP : at < key.length - 1 || !isVowel(key[at - 2]) ? 0.5 : 1;
  if (sound === 'n' && at > 0 && at < key.length - 1 && !isVowel(key[at + 1])) return 0.75;
  if (sound === 'y' && at > 0) return 0.5;
  return SLIP;
}

function distance(a: string, b: string, hindi: boolean, limit: number): number {
  const rows: number[][] = [[0]];
  for (let j = 1; j <= b.length; j += 1) rows[0]!.push(rows[0]![j - 1]! + leftOutCost(b, j - 1));
  for (let i = 1; i <= a.length; i += 1) {
    const row = [rows[i - 1]![0]! + leftOutCost(a, i - 1)];
    let least = row[0]!;
    for (let j = 1; j <= b.length; j += 1) {
      const pair = a[i - 1]! + b[j - 1]!;
      // The sound between r and d does not begin a word.
      const never = (hindi && NOT_IN_HINDI.has(pair)) || (i === 1 && j === 1 && (pair === 'rd' || pair === 'dr'));
      // The vowel of ऋ is written ri in the north and ru in the west: Mrinal, Mrunal.
      const afterR = a[i - 2] === 'r' && b[j - 2] === 'r' && (pair === 'iu' || pair === 'ui');
      const near = a[i - 1] === b[j - 1] ? 0 : never ? Infinity : afterR ? 0.5 : NEAR[pair] ?? Infinity;
      let cost = Math.min(rows[i - 1]![j - 1]! + near, rows[i - 1]![j]! + leftOutCost(a, i - 1), row[j - 1]! + leftOutCost(b, j - 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        // Parveen and Praveen are one name; any other pair in the wrong order is a slip.
        const aroundR = pair.includes('r') && (isVowel(a[i - 1]) || isVowel(b[j - 1]));
        cost = Math.min(cost, rows[i - 2]![j - 2]! + (aroundR ? 0.5 : 1));
      }
      row.push(cost);
      least = Math.min(least, cost);
    }
    if (least > limit) return Infinity;
    rows.push(row);
  }
  return rows[a.length]![b.length]!;
}

/** The longer a name, the more of it may differ before it is another name. */
const limitFor = (length: number) => (length <= 3 ? 0.25 : length === 4 ? 0.5 : length === 5 ? 0.75 : length <= 7 ? 1.25 : 1.5);

/** Two letters typed in the wrong order. */
function swapped(a: string, b: string): boolean {
  if (a.length !== b.length || a.length < 5) return false;
  const at = [...a].findIndex((letter, index) => letter !== b[index]);
  return at >= 0 && a[at] === b[at + 1] && a[at + 1] === b[at] && a.slice(at + 2) === b.slice(at + 2);
}

interface Term extends SpellingKey { written: string; person: number; onlyMaybe: boolean }
type Match = { person: number } | 'maybe' | null;

function compare(term: Term, word: SpellingKey, written: string): 'sure' | 'maybe' | null {
  const pairs = term.keys.flatMap((a) => word.keys.map((b) => [a, b] as const));
  const length = Math.min(term.key.length, word.key.length);
  if (term.key === word.key || (length >= LONG && pairs.some(([a, b]) => soft(a) === soft(b)))) {
    // Short words in small letters are more often plain words: rupee is not Rupi.
    const plainWord = !word.indic && length < LONG - 1 && written === written.toLowerCase();
    return plainWord || term.onlyMaybe ? 'maybe' : 'sure';
  }
  if (term.onlyMaybe) return null;
  if (swapped(term.written, written.toLowerCase())) return 'maybe';
  const limit = limitFor(length);
  return pairs.some(([a, b]) => distance(a, b, term.indic && word.indic, limit) <= limit) ? 'maybe' : null;
}

export interface OtherSpellings {
  mask: (text: string, label: (person: number) => string) => string;
  maybeNamed: (text: string) => boolean;
}

/** Words cut at the end of a line, and letters written one by one, put together again. */
const closed = (text: string) => text
  .replace(/(?<=[\p{L}\p{M}])[-\u00ad]\s*\n\s*(?=\p{L})/gu, '')
  .replace(/(?<![\p{L}\p{M}])\p{L}\p{M}*(?:[\s._-]\p{L}\p{M}*){3,}(?![\p{L}\p{M}])/gu, (letters) => letters.replace(/[\s._-]/g, ''));

/** `people` holds the names on record of each person; `common` are words that are nobody's name on their own. */
export function otherSpellings(people: string[][], common: Iterable<string>): OtherSpellings {
  const commonKeys = new Set([...common].map((word) => spellingKey(word)?.key));
  const terms: Term[] = [];
  /** What is looked for inside longer words. */
  const inside = new Set<string>();
  const keyOf = (word: string) => {
    const key = TOO_COMMON.test(word) ? null : spellingKey(word);
    return key && soundsIn(key.key) >= SHORTEST && !commonKeys.has(key.key) ? key : null;
  };
  const add = (word: string, person: number, onlyMaybe: boolean) => {
    const key = keyOf(word);
    if (!key || terms.some((term) => term.person === person && term.key === key.key && term.indic === key.indic)) return;
    terms.push({ ...key, written: word.toLowerCase(), person, onlyMaybe });
    if (key.key.length >= LONG) inside.add(key.key);
  };
  people.forEach((names, person) => {
    for (const words of names.map((name) => name.match(WORD) ?? [])) {
      words.forEach((word, index) => {
        add(word, person, false);
        const next = words[index + 1];
        if (next && keyOf(word) && keyOf(next)) inside.add(spellingKey(word + next)!.key);
      });
    }
  });
  // After all names as they are, so that a name on record is never held to be only possible.
  people.forEach((names, person) => names.flatMap((name) => name.match(WORD) ?? []).forEach((word) => add(word.replace(ENDINGS, ''), person, true)));

  const compared = (word: string): Match => {
    const key = keyOf(word);
    if (!key) return null;
    let found: Match = null;
    for (const term of terms) {
      const how = compare(term, key, word);
      if (how === 'sure') return { person: term.person };
      if (how) found = 'maybe';
    }
    return found;
  };
  const holdsName = (word: string) => {
    const first = word.replace(ENDINGS, '');
    const key = spellingKey(word)?.key ?? '';
    return (first !== word && compared(first) !== null) || [...inside].some((name) => key.length >= name.length && key.includes(name));
  };
  const known = new Map<string, Match>();
  const matchOf = (word: string): Match => {
    const before = known.get(word);
    if (before !== undefined) return before;
    let found: Match;
    if (ORDINARY_WORDS.has(word.normalize('NFC').toLowerCase())) {
      // Between two scripts nobody can tell the word from the name: सोना is gold, and it is Sona.
      const key = keyOf(word);
      found = key && terms.some((term) => term.indic !== key.indic && term.key === key.key) ? 'maybe' : null;
    } else {
      found = compared(word) ?? (holdsName(word) ? 'maybe' : null);
    }
    known.set(word, found);
    return found;
  };

  /** Two words that are one name on record: Mani Ben, Maniben. */
  const splitName = (words: string[]) => words.some((word, index) => {
    const next = words[index + 1];
    const start = next === undefined ? undefined : spellingKey(word)?.key;
    if (!start || !terms.some((term) => term.key.length > start.length && term.key.startsWith(start))) return false;
    const match = compared(word + next);
    return match !== null && match !== 'maybe';
  });

  return {
    mask(text, label) {
      if (terms.length === 0) return text;
      let changed = false;
      const out = text.replace(WORD_OR_LABEL, (word) => {
        const match = word.startsWith('[') ? null : matchOf(word);
        if (!match || match === 'maybe') return word;
        changed = true;
        return label(match.person);
      });
      return changed ? out.replace(/(\[Protected person \d+\])(?:[ \t]+\1)+/g, '$1') : text;
    },
    maybeNamed(text) {
      if (terms.length === 0) return false;
      return [...new Set([text, closed(text)])].some((reading) => {
        const words: string[] = reading.match(WORD) ?? [];
        return words.some((word) => matchOf(word) !== null) || splitName(words);
      });
    },
  };
}
