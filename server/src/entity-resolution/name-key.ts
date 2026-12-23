import { transliterateIndicToLatin } from '../nlp/transliterate.service.js';

export function stripHonorifics(name: string): string {
  let cleaned = name.replace(/\b(?:Shri|Smt|Mohd|Sardar|Dr|Mr|Mrs|Ms)\b\.?/gi, '').trim();
  const aliasMatch = cleaned.match(/^(.*?)\s+(?:S\/o|D\/o|W\/o|R\/o|alias|aka)\s+/i);
  if (aliasMatch && aliasMatch[1]) {
    cleaned = aliasMatch[1];
  }
  return cleaned.replace(/\s+/g, ' ').trim();
}

/** The form of a name people are matched by: Latin letters, no titles, lower case. */
export async function nameKey(name: string): Promise<string> {
  return stripHonorifics(await transliterateIndicToLatin(name.trim())).toLowerCase();
}

/** Where one name in a list ends and the next begins. */
const BETWEEN_NAMES = /[;,\n&]|\s(?:and|और|व|एवं|तथा)\s|\(?[\d०-९]{1,2}[.)]\s/;
/** What follows a name and describes the person, names a relative, or gives another name of the same person. */
const AFTER_NAME = new RegExp(
  String.raw`[(|@]|(?:^|\s)(?:[sdwcr]\s?\/\s?o|aged?|(?:son|daughter|wife|husband|father|resident) of|(?<=\S\s)(?:father|husband)|alias|a\.?k\.?a|urf|residing` +
  '|(?:सु)?पुत्र|(?:सु)?पुत्री|पत्नी|पति|पिता|उर्फ|निवासी)(?=[\\s.:-]|$)', 'iu');
/** Somebody who is not known is nobody's name. */
const NOT_KNOWN = new RegExp(
  String.raw`^(?:(?:an?|the|one|two|three|four|some|few|other|\d+|एक|दो|तीन|चार|कुछ|अन्य)\s+)*(?:un-?known|unidentified|unnamed|not\s+(?:yet\s+)?(?:known|identified|named|available|applicable)` +
  '|agyaa?t|अज्ञात|ना ?मालूम|(?:पता|मालूम|ज्ञात) नहीं)(?![\\p{L}\\p{M}])|^(?:nil|none|n\\.?\\/?a\\.?)$', 'iu');
/** Words that stand for a person and name none. A reader takes them for names in mails and messages. */
const ONLY_A_WORD =
  /^(?:\p{L}|an|the|me|you|he|him|she|her|we|us|they|them|some(?:one|body)|any(?:one|body)|every(?:one|body)|no(?:body| one)|person|people|user|customer|hey|hi|hello|sir|madam|mum|mom|dad|mother|father|son|daughter|brother|sister|uncle|aunt|niece|nephew|husband|wife|loved ones?)$/iu;

export const isNotKnown = (name: string): boolean => NOT_KNOWN.test(name.trim()) || ONLY_A_WORD.test(name.trim());

/**
 * The names a form field lists, as written. A field is compared name by name, never searched as
 * text: "called Sunil Verma" or "son of Ram Lal" does not list Sunil Verma or Ram Lal.
 */
export function namesListed(field: string): string[] {
  return field
    .split(BETWEEN_NAMES)
    .map((part) => part.split(AFTER_NAME)[0]!.trim().replace(/[.:-]+$/, '').trim())
    .filter((name) => name && !isNotKnown(name));
}
