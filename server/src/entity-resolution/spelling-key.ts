/**
 * The sound of a name as a short key, the same for the usual ways of spelling it in Latin letters, in Hindi and
 * in the other scripts of India: "Kalindee", "Kalindi" and "कालिंदी" have one key. Made without a service, so
 * that every word of a file can be looked at. It says that two words are written for the same sound, never that
 * two people are the same.
 *
 * In a key a capital stands for one sound: K G C J T D B are the breathed forms of k g c j t d b, S is sh,
 * E is ai, O is au, Y is gya, and A is a long a that is never left out in speech.
 */

const CONSONANTS: Record<string, string> = {
  क: 'k', ख: 'K', ग: 'g', घ: 'G', ङ: 'n', च: 'c', छ: 'C', ज: 'j', झ: 'J', ञ: 'n', ट: 't', ठ: 'T', ड: 'd', ढ: 'D', ण: 'n',
  त: 't', थ: 'T', द: 'd', ध: 'D', न: 'n', प: 'p', फ: 'f', ब: 'b', भ: 'B', म: 'm', य: 'y', र: 'r', ल: 'l', ळ: 'l', व: 'v',
  श: 'S', ष: 'S', स: 's', ह: 'h',
};
const VOWELS: Record<string, string> = {
  अ: 'a', आ: 'A', इ: 'i', ई: 'i', उ: 'u', ऊ: 'u', ऋ: 'ri', ऍ: 'e', ऎ: 'e', ए: 'e', ऐ: 'E', ऑ: 'o', ऒ: 'o', ओ: 'o', औ: 'O',
};
const SIGNS: Record<string, string> = {
  'ा': 'A', 'ि': 'i', 'ी': 'i', 'ु': 'u', 'ू': 'u', 'ृ': 'ri', 'ॅ': 'e', 'ॆ': 'e', 'े': 'e', 'ै': 'E', 'ॉ': 'o', 'ॊ': 'o', 'ो': 'o', 'ौ': 'O',
};
const NO_VOWEL = '्';
const NASAL = new Set(['ं', 'ँ', 'ੰ']);
const INDIC = /[\u0900-\u0d7f]/;

/** The scripts of India are laid out alike, so that a letter of one has the place of its Hindi counterpart. */
const inHindi = (letter: string) => {
  const point = letter.codePointAt(0)!;
  return point >= 0x0980 && point <= 0x0d7f && letter !== 'ੰ' ? String.fromCodePoint(0x0900 + (point & 0x7f)) : letter;
};

function fromIndic(word: string): string {
  const letters = [...word.normalize('NFD')].map(inHindi).filter((letter) => letter !== '़' && letter !== '\u200c' && letter !== '\u200d');
  let out = '';
  letters.forEach((letter, index) => {
    const consonant = CONSONANTS[letter];
    if (!consonant) {
      out += NASAL.has(letter) ? 'n' : (VOWELS[letter] ?? SIGNS[letter] ?? '');
      return;
    }
    const next = letters[index + 1];
    out += consonant;
    if (next === NO_VOWEL || (next && SIGNS[next])) return;
    // The last a of a word is written but not spoken, except where the word could not be spoken without it.
    const spoken = next !== undefined || (letters[index - 1] === NO_VOWEL && !/n.$/.test(out)) || out.endsWith('iy');
    if (spoken) out += 'a';
  });
  return out.replace(/Anv(?![aAeEioOu])/g, 'Aon').replace(/jn(?=[aAeEioOu])/g, 'Y').replace(/gy(?=[aAeEioOu])/g, 'Y');
}

/** In this order: what comes first is not seen by what follows. */
const LATIN: Array<[RegExp, string]> = [
  [/^(?:dny|gny|jny|jn|gn)(?=[aeiou])|gy(?=[aeiou])|dny(?=[aeiou])/g, 'Y'],
  [/^syed$/, 'saiyad'], [/qu(?=[aeiou])/g, 'k'], [/q|ck/g, 'k'], [/x/g, 'kS'], [/ksh/g, 'kS'],
  [/c?ch+h/g, 'C'], [/c?ch/g, '1'], [/c(?=[eiy])/g, 's'], [/c/g, 'k'], [/1/g, 'c'],
  [/w/g, 'v'], [/ph/g, 'f'], [/z/g, 'j'], [/sh/g, 'S'],
  [/k+h/g, 'K'], [/g+h/g, 'G'], [/j+h/g, 'J'], [/t+h/g, 'T'], [/d+h/g, 'D'], [/b+h/g, 'B'], [/rh/g, 'r'],
  [/(?<=...[aeiou])h$/, ''],
  [/aa+/g, 'A'], [/ee+|ea(?=.)|ie(?![aeiou])/g, 'i'], [/oo+/g, 'u'], [/oa/g, 'o'], [/eo$/, 'ev'],
  [/n(d)[ea]r$/, 'n$1ra'],
  // A y with no vowel after it is a vowel itself.
  [/(?<![aAeiou])y(?![aAeiou])/g, 'i'],
];

const fromLatin = (word: string) =>
  LATIN.reduce((out, [pattern, to]) => out.replace(pattern, to), word.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z]/g, ''));

const BREATHED: Record<string, string> = { k: 'K', g: 'G', c: 'C', j: 'J', t: 'T', d: 'D', b: 'B' };

/** What several spellings of one sound come down to. */
function settled(sounds: string): string {
  return sounds
    .replace(/m(?=[pfbB])/g, 'n')
    .replace(/([kgcjtdb])([KGCJTDB])|([KGCJTDB])([kgcjtdb])/g, (all, a?: string, B?: string, C?: string, d?: string) =>
      (a && BREATHED[a] === B ? B! : d && BREATHED[d] === C ? C! : all))
    .replace(/(.)\1+/g, '$1')
    .replace(/^iy[ae](?=[^aAeEioOu])/, 'E').replace(/i(?=[aAeEoOu])/g, 'iy').replace(/iy+(?=[aAeEoOu])/g, 'y')
    // A y between two vowels is not always heard: Ayesha and Aisha, Sayyed and Saiyad.
    .replace(/[aAeE][iy]+[aAeEi](?=[^aAeEioOuy])|[aAe][iy](?![aAeEioOu])/g, 'E')
    .replace(/[aA]va(?=[^aAeEioOu])|[aAo]v(?![aAeEioOu])|[aA][uo]|ou/g, 'O')
    .replace(/A/g, 'a')
    .replace(/(.)\1+/g, '$1');
}

const silentAt = (sounds: string, at: number) =>
  sounds[at] === 'a' && /[aAeEioOu]n?[^aAeEioOu]$/.test(sounds.slice(0, at)) && /^[^aAeEioOu]r?[aAeEioOu]/.test(sounds.slice(at + 1));

/** A short a between two spoken syllables is often not spoken, and then often not written: Chandani, Chandni. */
function withoutSilent(sounds: string, fromEnd: boolean): string {
  let out = sounds;
  for (let step = 0; step < sounds.length; step += 1) {
    const at = fromEnd ? sounds.length - 1 - step : step - (sounds.length - out.length);
    if (silentAt(out, at)) out = out.slice(0, at) + out.slice(at + 1);
  }
  return out;
}

export interface SpellingKey {
  /** The sounds as written. */
  key: string;
  /** All keys of the word: as written, and without an a that may be silent. */
  keys: string[];
  indic: boolean;
}

/** How long a key sounds: ai and au are two vowels in one. */
export const soundsIn = (key: string) => key.length + (key.match(/[EO]/g)?.length ?? 0);

/** Null for a word in letters this server cannot sound out. */
export function spellingKey(word: string): SpellingKey | null {
  const indic = INDIC.test(word);
  const sounds = indic ? fromIndic(word) : fromLatin(word);
  const key = settled(sounds);
  return key ? { key, keys: [...new Set([key, settled(withoutSilent(sounds, true)), settled(withoutSilent(sounds, false))])], indic } : null;
}
