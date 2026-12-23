/** Rows of a call list: who called whom, when, and on which side the phone stands that the list belongs to. */
import type { CountryCode } from 'libphonenumber-js';
import { areaIn, cellOf, placeIn } from './cell-place.js';
import { cleanCell, valueOrNull } from './cell-values.js';
import type { RowResult } from './bank.importer.js';
import { applyMapping } from './header.js';
import { isShortened } from './normalise-amount.js';
import { readZone } from './normalise-date.js';
import { isValidImei, isValidImsi, normalisePhone } from './normalise-phone.js';
import { clockOf, readWhen, type DateReading } from './read-when.js';
import { hashRow, ORIGIN, type RawRecord } from './records.js';
import type { ColumnMapping, FirstNumber, ImportProfileDef, NormalisedCdrRow } from './types.js';
import { lineKind } from './why-refused.js';

export type Side = 'MO' | 'MT' | 'UNKNOWN';

/** The database keeps a duration as a whole number of this size. No call lasts 68 years. */
const LONGEST = 2_147_483_647;

// Which side of the call a free-text call type names. Terminating is tested first because
// "MOBILE TERMINATED" also contains "MO".
export function sideOf(raw: string): Side {
  const s = raw.toUpperCase().replace(/[^A-Z]+/g, ' ');
  if (/TERM|INCOMING|MT|\bIN\b|(?:SMS|CALL|VOICE)IN\b|RECEIVED|MISSED/.test(s)) return 'MT';
  if (/ORIG|OUTGOING|MO|\bOUT\b|(?:SMS|CALL|VOICE)OUT\b|SENT/.test(s)) return 'MO';
  return 'UNKNOWN';
}

// Map raw callType strings to our enum values. SMS and data are recognised before the side,
// so that "SMS_MO" is never read as a voice call.
function mapCallType(raw: string, direction: Side): NormalisedCdrRow['callType'] {
  const s = raw.trim().toUpperCase();
  if (s.includes('DATA') || s.includes('GPRS')) return 'DATA';
  if (/SMS|\bSM[TO]\b|\bTEXT\b/.test(s)) return direction === 'MT' ? 'SMS_MT' : 'SMS_MO';
  const voice = s === '' || /VOICE|CALL|\bTELE/.test(s) || sideOf(s) !== 'UNKNOWN';
  if (!voice || direction === 'UNKNOWN') return 'OTHER';
  return direction === 'MT' ? 'VOICE_MT' : 'VOICE_MO';
}

/** Seconds, also as "35 sec", "1m 5s", `mm:ss` or `hh:mm:ss`. Anything else is left empty rather than guessed. */
export function parseDuration(raw: string): number | null {
  const s = raw.trim();
  const plain = /^(\d+)(?:\.0+)?\s*(?:s|secs?\.?|seconds?)?$/i.exec(s);
  if (plain) return Number(plain[1]);
  const spoken = /^(?:(\d+)\s*h(?:rs?|ours?)?\s*)?(\d+)\s*m(?:ins?)?\s*(\d+)\s*s(?:ecs?)?$/i.exec(s);
  if (spoken) return Number(spoken[1] ?? 0) * 3600 + Number(spoken[2]) * 60 + Number(spoken[3]);
  if (!/^\d+(:[0-5]\d){1,2}$/.test(s)) return null;
  return s.split(':').reduce((total, part) => total * 60 + Number(part), 0);
}

export function mapDirection(raw: string | undefined): Side {
  if (!raw) return 'UNKNOWN';
  const s = raw.trim().toUpperCase();
  if (s === 'MO' || s === 'MOC' || s === 'O' || s === 'OUT' || s === 'ORIG') return 'MO';
  if (s === 'MT' || s === 'MTC' || s === 'I' || s === 'IN' || s === 'TERM') return 'MT';
  // In the words of a phone's own call list.
  if (/^(INCOMING|MISSED|RECEIVED)\b/.test(s)) return 'MT';
  if (/^(OUTGOING|DIALL?ED)\b/.test(s)) return 'MO';
  return 'UNKNOWN';
}

/** The side a row names, from its direction column or else from its call type. */
export const sideIn = (mapped: Record<string, string>): Side => {
  const stated = mapDirection(cleanCell(mapped['direction']));
  return stated === 'UNKNOWN' ? sideOf(`${mapped['callType'] ?? ''} ${mapped['serviceType'] ?? ''}`) : stated;
};

/** The same few numbers stand in thousands of rows. */
const numbers = new Map<string, string | null>();

/** An Indian mobile number at once, any other by the full rules. */
function phoneOf(text: string, country: CountryCode | undefined): string | null {
  const indian = (country ?? 'IN') === 'IN' ? /^(?:\+?91|0|0091)?([6-9]\d{9})$/.exec(text) : null;
  if (indian) return `+91${indian[1]}`;
  const key = `${country ?? 'IN'} ${text}`;
  let number = numbers.get(key);
  if (number === undefined) {
    number = normalisePhone(text, country);
    if (numbers.size > 20_000) numbers.clear();
    numbers.set(key, number);
  }
  return number;
}

/** A number, the name a company sends messages under (VM-HDFCBK), or a short number of a service (121, 1930, 56767). */
export function partyOf(raw: string | undefined, country?: CountryCode): { party: string; note?: string } | { problem: string } {
  const text = cleanCell(raw).replace(/^(\d{7,})\.0+$/, '$1');
  if (text === '' || text === '-' || text === '0') return { problem: 'A number is missing in this row' };
  if (isShortened(text)) {
    return { problem: `Excel has shortened this number and its last digits are lost, so ask for the file as it was sent: ${text}` };
  }
  const number = phoneOf(text, country);
  if (number) return { party: number };
  // Callers over the internet show numbers that nobody has, and the call was made all the same. An Indian one is refused: there a digit is missing.
  const abroad = /^(?:\+|00)(?!91|0)(\d{8,15})$/.exec(text.replace(/[\s\-().]/g, ''));
  if (abroad) return { party: `+${abroad[1]}`, note: `No such number exists in the country of its code. It is kept as the list gives it: ${text}` };
  // A header by the rules for messages: two letters for operator and region, then the company.
  if (/^(?=.*[A-Z])[A-Z0-9]{2,3}[-_ ]?[A-Z0-9]{2,11}(?:[-_][A-Z])?$/i.test(text) && !/^\d+$/.test(text)) return { party: `SENDER:${text.toUpperCase()}` };
  if (/^(?:1\d{2,5}|5\d{4,5})$/.test(text)) return { party: `SENDER:${text}` };
  return { problem: `The number was not understood: ${text}` };
}

export interface CdrOptions {
  dates?: DateReading;
  country?: CountryCode;
  /** SUBSCRIBER: the first number is the phone the list belongs to, in incoming rows as well. */
  firstNumber?: FirstNumber;
}

function identity(raw: string | undefined, what: 'IMEI' | 'IMSI', warnings: string[]): string | null {
  const text = (valueOrNull(raw) ?? '').replace(/\.0+$/, '');
  if (text === '' || /^0+$/.test(text)) return null;
  if (isShortened(text)) {
    warnings.push(`Excel has shortened the ${what} and its last digits are lost: ${text}`);
    return null;
  }
  // Operators print a 0 where the check digit belongs, so a 0 says nothing about the number.
  if (what === 'IMEI' && !isValidImei(text) && !/^\d{14}0$/.test(text)) warnings.push('IMEI Luhn check failed: ' + text);
  if (what === 'IMSI' && !isValidImsi(text)) warnings.push('IMSI MCC check failed: ' + text);
  return text;
}

/** The day and the time, which can stand in one column, in two, or in two of which one holds both. */
function momentOf(mapped: Record<string, string>, dates: DateReading, zone: string) {
  const [both, day, time] = [cleanCell(mapped['callDatetime']), cleanCell(mapped['callDate']), cleanCell(mapped['callTime'])];
  if (both && day && clockOf(both)) return readWhen(day, both, dates, zone);
  return readWhen(both || day, (both && !day ? undefined : time) || undefined, dates, zone);
}

function callIn(mapped: Record<string, string>, cells: string[], { dates, country, firstNumber }: CdrOptions): string | Omit<NormalisedCdrRow, 'rawRowHash'> {
  const warnings: string[] = [];
  const zone = readZone(cleanCell(mapped['timeZone']));
  if (!zone) return 'Time zone not understood: ' + mapped['timeZone'];
  const when = momentOf(mapped, dates ?? { order: 'DMY' }, zone);
  if ('problem' in when) return lineKind(cells) ?? when.problem;
  if (when.open) warnings.push(`Day and month could be the other way round: ${when.local}`);
  if (!when.hasTime) warnings.push('The row gives a day and no time');

  const [first, second] = [partyOf(mapped['aParty'], country), partyOf(mapped['bParty'], country)];
  if ('problem' in first) return first.problem;
  if ('problem' in second) return second.problem;
  for (const { note } of [first, second]) if (note) warnings.push(note);

  const typeText = [mapped['callType'], mapped['serviceType']].map(cleanCell).filter(Boolean).join(' ');
  // The direction column wins; a call type such as "SMS_MT" also names the side.
  const typeSide = sideOf(typeText);
  const direction = sideIn(mapped);
  // With no side stated anywhere, the calling number is taken as the subject.
  const callType = mapCallType(typeText, typeSide === 'UNKNOWN' ? direction : typeSide);
  const isTurned = firstNumber === 'SUBSCRIBER' && direction === 'MT';
  const [aParty, bParty] = isTurned ? [second.party, first.party] : [first.party, second.party];

  const durationRaw = valueOrNull(mapped['duration']) ?? '';
  const durationSeconds = parseDuration(durationRaw);
  if (durationSeconds !== null && durationSeconds > LONGEST) return `The duration is longer than any call: ${durationRaw}`;
  if (durationRaw && durationSeconds === null) warnings.push('Duration not understood: ' + durationRaw);

  const [firstCellId, lastCellId] = [cellOf(mapped['firstCellId']), cellOf(mapped['lastCellId'])];
  const lac = valueOrNull(mapped['lac']) ?? areaIn(firstCellId) ?? areaIn(lastCellId);
  const towers = [placeIn(mapped, 'first', firstCellId, lac), placeIn(mapped, 'last', lastCellId, areaIn(lastCellId) ?? lac)].filter((tower) => tower !== null);

  return {
    aParty,
    bParty,
    // IMEI and IMSI belong to the phone of the list: the caller of an outgoing call, the called one of an incoming call.
    targetMsisdn: direction === 'MT' ? bParty : aParty,
    direction,
    callType,
    occurredAtUtc: when.utc,
    occurredAtLocal: when.local,
    durationSeconds,
    imei: identity(mapped['imei'], 'IMEI', warnings),
    imsi: identity(mapped['imsi'], 'IMSI', warnings),
    firstCellId,
    lastCellId,
    lac,
    roamingCircle: valueOrNull(mapped['roamingCircle']),
    ...(towers.length > 0 && { towers }),
    warnings,
  };
}

export async function* normaliseCdrRows(
  rows: AsyncIterable<RawRecord>,
  mapping: ColumnMapping,
  profile: ImportProfileDef | null,
  options: CdrOptions = {},
): AsyncIterable<RowResult<NormalisedCdrRow>> {
  let count = 0;
  // Two messages in one minute can look exactly alike; the second one is not a repeat of the first.
  const seen = new Map<string, number>();
  const dates = options.dates ?? { order: profile?.dateFormat.startsWith('M') ? 'MDY' : 'DMY' };

  for await (const rawRow of rows) {
    count++;
    const origin = rawRow[ORIGIN];
    const place = { rowNumber: origin?.row ?? count, ...(origin?.page && { page: origin.page }) };
    const read = origin?.problem ?? callIn(applyMapping(rawRow, mapping), Object.values(rawRow), { ...options, dates });
    if (typeof read === 'string') {
      yield { error: read, rawRow, ...place };
      continue;
    }
    const hash = origin?.hash ?? hashRow(rawRow);
    const occurrence = (seen.get(hash) ?? 0) + 1;
    seen.set(hash, occurrence);
    yield {
      row: {
        ...read,
        rawRowHash: occurrence === 1 ? hash : `${hash}:${occurrence}`,
        ...(origin && { sourceRow: origin.row }),
        ...(origin?.page && { sourcePage: origin.page }),
      },
      ...place,
    };
  }
}
