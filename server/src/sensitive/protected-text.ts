/**
 * Takes a protected person (BNS s.72, JJ Act s.74) out of free text: generated answers, quoted
 * passages, saved chat and case exports. The field-level response mask cannot see inside a
 * sentence. What the record holds is matched: names, aliases, names as files wrote them, each part
 * of a name, and the numbers of their phones, accounts and vehicles. Other spellings are found by their
 * sound (other-spellings.ts): the sure ones are masked, a word that only comes near a name is reported by
 * `doubt`. No rule finds every spelling.
 */
import { createHash } from 'node:crypto';
import prisma from '../lib/db.js';
import { loadCasePeople, stillHidden } from '../cases/case-entities.service.js';
import { otherSpellings, SPELLING_RULES } from './other-spellings.js';
import { LABELS, readings, stillNamed } from './still-named.js';

/** Titles and name words so common that removing them on their own would gut ordinary text. */
const NOT_A_NAME = new Set([
  'shri', 'shree', 'smt', 'kumari', 'kumar', 'devi', 'singh', 'bai', 'ben', 'bhai', 'miss', 'mrs',
  'alias', 'urf', 'son', 'wife', 'daughter', 'victim', 'child', 'minor', 'unknown', 'the',
  'श्री', 'श्रीमती', 'कुमारी', 'कुमार', 'देवी', 'सिंह', 'बाई', 'उर्फ',
]);
const MIN_PART = 3;

const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
/** Bounded by anything that is not a letter, vowel sign or digit, in any script. */
const whole = (alternatives: string) =>
  new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])(?:${alternatives})(?![\\p{L}\\p{M}\\p{N}])`, 'giu');

function nameTerms(names: string[]): string[] {
  const parts = names.flatMap((name) => name.split(/[\s,.()]+/));
  return [...new Set([...names, ...parts].map((term) => term.trim()))]
    .filter((term) => term.length >= MIN_PART && !NOT_A_NAME.has(term.toLowerCase()))
    // Longest first, so that a full name is replaced once and not part by part.
    .sort((a, b) => b.length - a.length || (a < b ? -1 : 1));
}

const namePattern = (terms: string[]) => whole(terms.map((term) => term.split(/\s+/).map(escape).join('\\s+')).join('|'));

/** A number as people write it: with spaces or hyphens between any of its characters. */
const spaced = (value: string) => [...value].map(escape).join('[\\s-]?');

function numbersOf(asset: {
  phone: { number: string } | null;
  bankAccount: { accountNumber: string } | null;
  vehicle: { plateNumber: string } | null;
}): Array<{ value: string; pattern: RegExp }> {
  const found: Array<{ value: string; pattern: RegExp }> = [];
  const phone = asset.phone?.number.replace(/\D/g, '').slice(-10);
  if (phone && phone.length >= 6) found.push({ value: phone, pattern: whole(`(?:\\+?91[\\s-]?|0)?${spaced(phone)}`) });
  for (const value of [asset.bankAccount?.accountNumber, asset.vehicle?.plateNumber]) {
    const compact = value?.replace(/[\s-]/g, '');
    if (compact && compact.length >= 6) found.push({ value: compact, pattern: whole(spaced(compact)) });
  }
  return found;
}

export type TextMask = (text: string) => string;

export type Doubt = 'STILL_NAMED' | 'MAYBE_NAMED';

export interface Protection {
  mask: TextMask;
  /** Whether a protected name or number can, or may, still be made out in a text that was masked. */
  stillNamed: (text: string) => boolean;
  /** The same with the reason: the name or number itself, or a word that may be another spelling of it. */
  doubt: (text: string) => Doubt | null;
  /** Only the numbers of their phones, accounts and vehicles, for tables of calls. */
  maskNumbers: TextMask;
  /** Protected people whose record holds no name to look for. Nobody can tell whether a text names them. */
  withoutName: number;
  /** How many protected people have a name that is taken out. A second record with the same name does not count again. */
  names: number;
  /** Changes when somebody is protected, is no longer protected, or gets another name or number. */
  rulesHash: string;
}

/** `shown`: people whose names an officer opened with a reason in this sign-in. Only for that officer's own screens. */
export async function loadProtection(caseId: string, shown: string[] = []): Promise<Protection> {
  const casePeople = await loadCasePeople(caseId);
  const { links, protectedIds, sameName } = casePeople;
  const hiddenIds = stillHidden(casePeople, shown);
  const rules: Array<[RegExp, string]> = [];
  const numberRules: Array<[RegExp, string]> = [];
  const names: string[] = [];
  const recorded: string[][] = [];
  const labels: string[] = [];
  const numbers: string[] = [];
  let withoutName = 0;
  let hiddenNames = 0;

  if (protectedIds.size > 0) {
    const readings = await prisma.personNameReading.findMany({
      where: { personId: { in: [...protectedIds] } }, select: { personId: true, wording: true }, orderBy: { id: 'asc' },
    });
    const people = new Map(links.filter((l) => protectedIds.has(l.personId)).map((l) => [l.personId, l.person]));
    [...people].forEach(([personId, person], index) => {
      // The numbers in the labels stay the same whoever looks.
      if (!hiddenIds.has(personId)) return;
      const written = readings.filter((reading) => reading.personId === personId).map((reading) => reading.wording);
      const terms = nameTerms([person.fullName, ...person.aliases, ...written].filter((n): n is string => !!n));
      if (terms.length === 0) {
        withoutName += 1;
        return;
      }
      if (!sameName.has(personId)) hiddenNames += 1;
      labels.push(`[Protected person ${index + 1}]`);
      rules.push([namePattern(terms), labels.at(-1)!]);
      names.push(...terms);
      recorded.push(terms);
    });

    const assets = await prisma.ownership.findMany({
      where: { personId: { in: [...hiddenIds] } },
      select: {
        phone: { select: { number: true } },
        bankAccount: { select: { accountNumber: true } },
        vehicle: { select: { plateNumber: true } },
      },
    });
    for (const { value, pattern } of assets.flatMap(numbersOf)) {
      numberRules.push([pattern, '[Protected number]']);
      numbers.push(value);
    }
    rules.push(...numberRules);
  }
  const replaced = (text: string, all: Array<[RegExp, string]>) => all.reduce((out, [pattern, label]) => out.replace(pattern, label), text);

  const written = [withoutName, ...rules.map(([pattern, label]) => `${label} ${pattern.source}`).sort(), ...(recorded.length > 0 ? [SPELLING_RULES] : [])];
  const spellings = otherSpellings(recorded, NOT_A_NAME);
  const named = stillNamed(names, numbers);
  const doubt = (text: string): Doubt | null => {
    if (named(text)) return 'STILL_NAMED';
    return readings(text.replace(LABELS, ' ')).some(spellings.maybeNamed) ? 'MAYBE_NAMED' : null;
  };
  return {
    mask: (text) => spellings.mask(replaced(text, rules), (person) => labels[person]!),
    maskNumbers: (text) => replaced(text, numberRules),
    stillNamed: (text) => doubt(text) !== null,
    doubt,
    withoutName,
    names: hiddenNames,
    rulesHash: createHash('sha256').update(JSON.stringify(written)).digest('hex'),
  };
}

export const protectedTextMask = async (caseId: string): Promise<TextMask> => (await loadProtection(caseId)).mask;

/** Every string in a plain response body. Dates and other class instances are left as they are. */
export function maskDeep<T>(value: T, mask: TextMask): T {
  if (typeof value === 'string') return mask(value) as T;
  if (Array.isArray(value)) return value.map((item) => maskDeep(item, mask)) as T;
  if (value === null || typeof value !== 'object') return value;
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return value;
  return Object.fromEntries(Object.entries(value).map(([key, field]) => [key, maskDeep(field, mask)])) as T;
}

export async function maskForCase<T>(caseId: string, value: T): Promise<T> {
  return maskDeep(value, await protectedTextMask(caseId));
}

/** Where people write or name things. Kinds, states, ids and dates are left alone, or a name that sounds like one would break a screen. */
const WRITTEN = new Set([
  'narrative', 'summary', 'title', 'sourceTitle', 'fileName', 'originalFileName', 'text', 'value', 'file', 'picture', 'reason', 'message', 'error', 'errorMessage', 'holderName',
]);

export function maskWritten<T>(value: T, mask: TextMask, isText = false): T {
  if (typeof value === 'string') return isText ? (mask(value) as T) : value;
  if (Array.isArray(value)) return value.map((item) => maskWritten(item, mask, isText)) as T;
  if (value === null || typeof value !== 'object') return value;
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return value;
  return Object.fromEntries(Object.entries(value).map(([key, field]) => [key, maskWritten(field, mask, WRITTEN.has(key))])) as T;
}

/** The answer for a screen of the case, with protected people taken out of everything that is written in it. */
export async function hideInAnswer<T>(caseId: string, value: T, shown: string[] = []): Promise<T> {
  return maskWritten(value, (await loadProtection(caseId, shown)).mask);
}
