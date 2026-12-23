/**
 * Replaces names, numbers and addresses in a page before it leaves, and puts them back in what comes back.
 * Hidden is what the names service finds, who is on record in the case, and what looks like a number of a
 * person. A name that none of these knows stays in the text: this makes it less, not nothing.
 */
import { loadCasePeople } from '../cases/case-entities.service.js';
import { extractEntitiesAndRelations } from '../nlp/ner-client.service.js';
import { plainDigits, typedValues } from '../parsers/pdf/typed-values.js';
import { AppError } from '../types/app-error.js';

export interface Hidden {
  text: string;
  /** How many different names and numbers were replaced. */
  count: number;
  restore(quote: string): string;
}

const TOKENS: Record<string, string> = {
  person: 'PERSON', accused: 'PERSON', complainant: 'PERSON', victim: 'PERSON', witness: 'PERSON', location: 'PLACE',
  mobile: 'PHONE', phone: 'PHONE', bank_account: 'NUMBER', aadhaar: 'NUMBER', pan: 'NUMBER', imei: 'NUMBER', upi: 'ACCOUNT', email: 'EMAIL', vehicle: 'VEHICLE',
};
const PATTERNS: Array<[string, RegExp]> = [
  ['EMAIL', /[\w.%+-]+@[\w.-]+/g],
  // Tax numbers: they hold the PAN of the owner.
  ['NUMBER', /(?<![A-Z\d])(?:\d{2})?[A-Z]{5}\d{4}[A-Z](?:[A-Z\d]Z[A-Z\d])?(?![A-Z\d])/g],
  ['NUMBER', /(?<!\d)\d{4}[ -]\d{4}[ -]\d{4}(?!\d)/g],
];
/** A line that gives an address goes as a whole. */
const ADDRESS = /\b(?:address|pin\s*(?:code)?|road|street|nagar|colony|sector|plot|flat|floor|lane|marg|village|tehsil|dist(?:rict)?|h\.?\s?no)\b|पता|पिन|गली|मार्ग|नगर|मोहल्ला|ग्राम|तहसील|जिला|ज़िला/i;
/** "Meerut - 250001", but not "INVOICE-250001". */
const PLACE_AND_PIN = /(?!INVOICE)(?:\p{Lu}\p{Ll}{2,}|\p{Lu}{5,}|[\u0900-\u097f]{2,})\s*[-–]\s*[1-9]\d{2}\s?\d{3}(?!\d)/u;
const LABELLED = /^(.*?(?:address|पता)[^:]*:\s*)(.+)$/i;

/** One invented sentence goes along: when no model finds a name in it, the service is running without its models. */
const PROBE = 'Shri Ramesh Kumar Verma lives in Meerut.';
const NOT_HIDDEN = 'Names could not be hidden, so nothing was sent.';

async function namesIn(text: string): Promise<Array<{ label: string; text: string }>> {
  const [found] = await extractEntitiesAndRelations([`${text}\n\n${PROBE}`], 1).catch(() => {
    throw AppError.serviceUnavailable(503, `The names service did not answer. ${NOT_HIDDEN}`);
  });
  const { entities } = found!;
  if (!entities.some(({ start, source, label }) => start >= text.length && source !== 'rule' && TOKENS[label] === 'PERSON')) {
    throw AppError.serviceUnavailable(503, `The names service is running without its models. ${NOT_HIDDEN}`);
  }
  return entities.filter(({ start }) => start < text.length);
}

const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
/** A name is hidden as a whole word: "Ram" is not hidden inside "Program". */
const asWritten = (value: string, kind: string) =>
  (kind === 'PERSON' || kind === 'PLACE' ? `(?<![\\p{L}\\p{M}])${escape(value)}(?![\\p{L}\\p{M}])` : escape(value));

/** `lines` are the printed lines of one page. They come back one for one. */
export async function hideNames(caseId: string, lines: string[]): Promise<Hidden> {
  const [names, { links }] = await Promise.all([namesIn(lines.join('\n')), loadCasePeople(caseId)]);
  return hide(lines, names, links.flatMap(({ person }) => [person.fullName, ...person.aliases]));
}

/** `found` comes from the names service, `known` from the case. What has a fixed form is hidden without either. */
export function hide(lines: string[], found: Array<{ label: string; text: string }>, known: Array<string | null>): Hidden {
  const text = lines.join('\n');
  const secrets = new Map<string, string>(); // what is hidden, in small letters, and as what
  const secret = (kind: string | undefined, value: string) => {
    const wanted = value.trim().toLowerCase();
    if (kind && wanted.length >= 3 && !secrets.has(wanted)) secrets.set(wanted, kind);
  };

  for (const line of lines) if (ADDRESS.test(line) || PLACE_AND_PIN.test(line)) secret('ADDRESS', LABELLED.exec(line)?.[2] ?? line);
  for (const { label, text: name } of found) for (const part of name.split('\n')) secret(TOKENS[label], part);
  for (const name of known) if (name) secret('PERSON', name);
  for (const [kind, pattern] of PATTERNS) {
    for (const { 0: value, index } of plainDigits(text).matchAll(pattern)) secret(kind, text.slice(index, index + value.length));
  }
  for (const { kind, value } of typedValues(text)) if (kind === 'phone' || kind === 'account') secret(kind === 'phone' ? 'PHONE' : 'NUMBER', value);

  const tokens = new Map<string, string>();
  const counts: Record<string, number> = {};
  // One pass, longest first, so that nothing is replaced inside a token.
  const pattern = [...secrets].sort(([a], [b]) => b.length - a.length).map(([value, kind]) => asWritten(value, kind)).join('|');
  const replaced = !pattern ? text : text.replace(new RegExp(pattern, 'giu'), (written) => {
    const before = [...tokens].find(([, value]) => value === written);
    if (before) return before[0];
    const kind = secrets.get(written.toLowerCase()) ?? 'NAME';
    counts[kind] = (counts[kind] ?? 0) + 1;
    const token = `[${kind}_${counts[kind]}]`;
    tokens.set(token, written);
    return token;
  });
  return { text: replaced, count: tokens.size, restore: (quote) => quote.replace(/\[[A-Z]+_\d+\]/g, (token) => tokens.get(token) ?? token) };
}
