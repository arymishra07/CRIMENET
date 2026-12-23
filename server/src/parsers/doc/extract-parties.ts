/**
 * Which numbers a form lists under which person: "Name : Ravi Kumar", then "Mobile : 98765 43210".
 *
 * Only labelled lines count, and only while it is clear whose they are. A number that could
 * belong to someone else is left out: a missing link is noticed, a wrong one is believed.
 */
import { normalisePhone } from '../../importers/normalise-phone.js';

export interface PartyAccount {
  accountNumber: string;
  ifsc?: string;
}

export interface Party {
  name: string;
  /** E.164. */
  phones: string[];
  accounts: PartyAccount[];
  /** Capitals and digits only: "DL3CAB1234". */
  vehicles: string[];
  /** Set when the name's own label says the person complains, saw it or suffered it. */
  as?: 'complainant' | 'witness' | 'victim';
}

const NAME_LABELS = new Set([
  'name', 'full name', 'accused', 'accused name', 'name of accused', 'name of the accused', 'accused particulars',
  'complainant', 'complainant name', 'name of complainant', 'name of the complainant', 'complainant / informant',
  'informant', 'informant name', 'name of informant', 'victim name', 'name of victim', 'witness name', 'name of witness',
  'suspect name', 'account holder', 'account holder name', 'name of account holder', 'owner name', 'name of owner',
  'author name', 'sender name', 'receiver name', 'contact name',
  'नाम', 'पूरा नाम', 'आरोपी का नाम', 'शिकायतकर्ता का नाम', 'नाव', 'पूर्ण नाव', 'आरोपीचे नाव', 'तक्रारदाराचे नाव',
  'નામ', 'પૂરું નામ', 'આરોપીનું નામ', 'ફરિયાદીનું નામ',
]);

function partOf(label: string): Party['as'] {
  if (/complainant|informant|शिकायतकर्ता|तक्रारदार|ફરિયાદી/.test(label)) return 'complainant';
  if (/witness/.test(label)) return 'witness';
  return /victim/.test(label) ? 'victim' : undefined;
}

const PHONE_LABEL = /\b(?:phone|telephone|mobile|mob|cell|whatsapp|contact (?:no|number))\b|फोन|फ़ोन|मोबाइल|मोबाईल|दूरभाष|ફોન|મોબાઇલ|મોબાઈલ/;
const ACCOUNT_LABEL = /\b(?:account|a\/c|acct)\b(?!.*\b(?:holder|name|type|branch)\b)|खाता (?:संख्या|नंबर|क्रमांक)|खाते क्रमांक|ખાતા નંબર/;
const IFSC_LABEL = /\bifsc\b/;
const VEHICLE_LABEL = /\b(?:vehicle|car|bike|motorcycle)\b.*\b(?:no|number)\b|\bregistration (?:no|number)\b|वाहन (?:नंबर|क्रमांक|संख्या)|गाड़ी नंबर|વાહન નંબર/;
/** A number that belongs to somebody or something other than the person the block is about. */
const NOT_THEIRS = /\b(?:station|officer|father|mother|husband|wife|guardian|relative|emergency|bank|branch|stolen|lost|snatched|missing|robbed|victim|counterparty|beneficiary|model|make)\b/;
/** The block at the end of an FIR that an officer signs. */
const OFFICER_LABEL = /\b(?:rank|designation|belt no|buckle no|badge no)\b|पद(?:नाम)?$|हुद्दा/;
const ADDRESS_LABEL = /\baddress\b|पता|पत्ता|સરનામું/;

// \b knows only Latin letters, so the Hindi and Gujarati words need an ending of their own.
const NOT_A_NAME = /^(?:unknown|not known|not available|not applicable|nil|none|na|n\/a)\b|^(?:अज्ञात|અજ્ઞાત)(?![\p{L}\p{M}])|\b(?:pvt|ltd|limited|llp|bank|traders|enterprises|store|company|police)\b/iu;
const LETTERS = /^[\p{L}\p{M}.'’ ]+$/u;
/** Words that go on describing the person just named, so a number after them is still theirs. */
const DESCRIBES_THEM = /^(?:s\/o|d\/o|w\/o|r\/o|c\/o|aged?\b|resident\b|residing\b|male\b|female\b|son of|daughter of|wife of|\d{1,2}\s*(?:yrs?|years?))/i;

const INDIAN_MOBILE = /(?<![\d+])(?:\+?91[\s-]?|0)?[6-9]\d{4}[\s-]?\d{5}(?!\d)/g;
const WITH_COUNTRY_CODE = /\+\d[\d\s()-]{8,16}\d/g;
const IFSC = /\b[A-Z]{4}0[A-Z0-9]{6}\b/;
const PLATE = /^(?:[A-Z]{2}\d{1,2}[A-Z]{1,3}\d{4}|\d{2}BH\d{4}[A-Z]{1,2})$/;

const unique = <T>(items: T[]): T[] => [...new Set(items)];

export function phonesIn(text: string): string[] {
  const found = text.match(INDIAN_MOBILE) ?? text.match(WITH_COUNTRY_CODE) ?? [];
  return unique(found.map((raw) => normalisePhone(raw)).filter((n): n is string => n !== null && n.startsWith('+')));
}

/** "7. (a) Mobile No." reads as "mobile no". */
function cleanLabel(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^(?:\(?(?:\d{1,2}|[a-z]|[ivx]{1,4})[.)]\s*)+/, '')
    .replace(/[.\s]+$/, '')
    .replace(/\s+/g, ' ');
}

/** The person's name at the start of a value, and what follows it. */
export function splitName(value: string): { name: string; rest: string } | null {
  const end = value.search(/[,;(|@\d]|\s{2,}|\s(?:s\/o|d\/o|w\/o|r\/o|c\/o|aged?)\b|\s(?:(?:सु)?पुत्र|(?:सु)?पुत्री|पत्नी|पति|पिता|उर्फ)(?![\p{L}\p{M}])/iu);
  const name = (end === -1 ? value : value.slice(0, end)).trim().replace(/\s*[-–]$/, '');
  if (name.length < 2 || !LETTERS.test(name) || name.split(/\s+/).length > 5 || NOT_A_NAME.test(name)) return null;
  return { name, rest: end === -1 ? '' : value.slice(end) };
}

/** A number written on the same line as the name, when nobody else is named in between. */
function inlinePhones(rest: string): string[] {
  const phones = phonesIn(rest);
  if (phones.length !== 1) return [];
  const before = rest.slice(0, rest.search(INDIAN_MOBILE)).replace(/(?:mobile|mob|phone|ph|contact|tel)\.?\s*(?:no|number)?\.?\s*[:.-]*\s*$/i, '');
  const between = before.replace(/^[\s,;(|-]+|[\s,;(|-]+$/g, '');
  if (/\s(?:and|&)\s|\bऔर\b/i.test(between) || (between.match(/\b[sdw]\/o\b/gi) ?? []).length > 1) return [];
  return between === '' || DESCRIBES_THEM.test(between) ? phones : [];
}

/** Puts a second labelled field on the same line, as two-column forms have, on a line of its own. */
const onePerLine = (text: string): string[] =>
  text
    .replace(/(?:[ \t]{2,}|\t|\s*[|;]\s*)(?=[\p{L}][\p{L}\p{M}./ ]{1,30}\s*:)/gu, '\n')
    .split(/\r?\n/);

export function extractParties(text: string): Party[] {
  const parties: Party[] = [];
  let current: (Party & { signedByOfficer?: boolean }) | null = null;
  let inAddress = false;

  const close = () => {
    if (current && !current.signedByOfficer && LETTERS.test(current.name)) {
      const { name, phones, accounts, vehicles, as } = current;
      parties.push({ name, phones: unique(phones), accounts, vehicles: unique(vehicles), ...(as && { as }) });
    }
    current = null;
    inAddress = false;
  };

  for (const line of onePerLine(text)) {
    if (line.trim() === '') continue;
    const match = line.match(/^\s*([^:]{1,60}?)\s*:\s*(.*)$/);
    if (!match) {
      // An address runs over several lines. Anything else is prose or a heading: the block is over.
      if (!inAddress) close();
      continue;
    }
    const label = cleanLabel(match[1]!);
    const value = match[2]!.trim();

    if (NAME_LABELS.has(label)) {
      close();
      const named = splitName(value);
      if (named) current = { name: named.name, phones: inlinePhones(named.rest), accounts: [], vehicles: [], as: partOf(label) };
      continue;
    }
    // A label with nothing after it is a section heading.
    if (value === '') {
      close();
      continue;
    }
    if (!current) continue;
    const party: Party & { signedByOfficer?: boolean } = current;
    inAddress = ADDRESS_LABEL.test(label);

    if (OFFICER_LABEL.test(label)) party.signedByOfficer = true;
    else if (NOT_THEIRS.test(label) && !/^bank (?:account|a\/c)/.test(label)) continue;
    else if (IFSC_LABEL.test(label)) {
      const ifsc = value.toUpperCase().match(IFSC)?.[0];
      const last = party.accounts.at(-1);
      if (ifsc && last && !last.ifsc) last.ifsc = ifsc;
    } else if (PHONE_LABEL.test(label)) party.phones.push(...phonesIn(value));
    else if (ACCOUNT_LABEL.test(label)) {
      const accountNumber = value.replace(/(?<=\d)[\s-](?=\d)/g, '').match(/(?<!\d)\d{9,18}(?!\d)/)?.[0];
      const ifsc = value.toUpperCase().match(IFSC)?.[0];
      if (accountNumber) party.accounts.push({ accountNumber, ...(ifsc && { ifsc }) });
    } else if (VEHICLE_LABEL.test(label)) {
      // Delhi's office number is written both ways, DL 03 C and DL 3 C.
      const plate = value.toUpperCase().replace(/[\s-]/g, '').replace(/^DL0(?=\d)/, 'DL');
      if (PLATE.test(plate)) party.vehicles.push(plate);
    }
  }
  close();

  return parties;
}
