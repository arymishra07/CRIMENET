/**
 * The day and time of a row, in the ways banks and operators write them. One order holds for a whole column: day first,
 * as in India, unless the officer says otherwise. Nothing is guessed row by row.
 */
import { DateTime } from 'luxon';
import type { DateOrder } from './normalise-date.js';

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const FIRST_YEAR = 1970;
const DAY_MS = 86_400_000;
const IST_MS = 5.5 * 3_600_000;

export interface Day { year: number; month: number; day: number }
export interface Clock { hour: number; minute: number; second: number }
export interface DateReading {
  order: DateOrder;
  /** Most days of the column are plain day numbers of Excel. Only then is a five-digit number a day. */
  serials?: boolean;
  /** The column itself shows the order, by a day over 12, or the officer said it. No row of it is in doubt then. */
  settled?: boolean;
}

interface Found { day: Day; rest: string; /** Day and month could be the other way round. */ open?: boolean; offset?: string }

const yearOf = (text: string) => (text.length === 2 ? 2000 + Number(text) : Number(text));

function byWord(text: string): Found | null {
  const clean = text.replace(/^(?:mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?|sun)(?:day)?[,.\s]+/i, '');
  const first = /^(\d{1,2})(?:st|nd|rd|th)?[\s\-/.]*([a-z]{3,9})\.?[\s\-/.,']*(\d{4}|\d{2})(?!\d)/i.exec(clean);
  const second = first ? null : /^([a-z]{3,9})\.?[\s\-/.]*(\d{1,2})(?:st|nd|rd|th)?[\s\-/.,]+(\d{4})(?!\d)/i.exec(clean);
  const [whole = '', day, word, year] = first ?? (second ? [second[0], second[2], second[1], second[3]] : []);
  const month = word ? MONTHS.findIndex((name) => name.startsWith(word.toLowerCase())) + 1 : 0;
  return month > 0 ? { day: { year: yearOf(year!), month, day: Number(day) }, rest: clean.slice(whole.length) } : null;
}

/** The day at the front of the text, and what stands after it. */
function dayAtFront(text: string, { order, serials }: DateReading): Found | null {
  const iso = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?!\d)/.exec(text);
  if (iso) return { day: { year: Number(iso[1]), month: Number(iso[2]), day: Number(iso[3]) }, rest: text.slice(iso[0].length) };
  const parts = /^(\d{1,2})\s?[-/.]\s?(\d{1,2})\s?[-/.]\s?(\d{4}|\d{2})(?!\d)/.exec(text) ?? /^(\d{1,2}) (\d{1,2}) (\d{4})(?!\d)/.exec(text);
  if (parts) {
    const [a, b] = [Number(parts[1]), Number(parts[2])];
    const [day, month] = order === 'MDY' ? [b, a] : [a, b];
    return { day: { year: yearOf(parts[3]!), month, day }, rest: text.slice(parts[0].length), open: a <= 12 && b <= 12 && a !== b };
  }
  const packed = /^((?:19|20)\d\d)(\d\d)(\d\d)(?=\D|$|\d{6}$)/.exec(text);
  if (packed) return { day: { year: Number(packed[1]), month: Number(packed[2]), day: Number(packed[3]) }, rest: text.slice(8) };
  const serial = serials ? /^(\d{5})(\.\d+)?$/.exec(text) : null;
  if (serial) {
    const at = new Date((Number(serial[1]) - 25_569) * DAY_MS);
    return { day: { year: at.getUTCFullYear(), month: at.getUTCMonth() + 1, day: at.getUTCDate() }, rest: serial[2] ? `0${serial[2]}` : '' };
  }
  return byWord(text);
}

/** A time of day. Null: there is something, and it is no time. */
export function clockOf(raw: string): (Clock & { offset?: string }) | null | undefined {
  let text = raw.trim().replace(/^[T,;\-\s]+/i, '').replace(/\s*(?:hrs?|hours)\.?$/i, '');
  if (text === '') return undefined;
  const offset = /(?<=\d)\s*(Z|UTC|GMT|IST|(?:UTC|GMT)?\s*[+-]\d{1,2}:?(?:[0-5]\d)?)$/i.exec(text);
  if (offset && !/^\d{1,2}[-/]/.test(text)) text = text.slice(0, offset.index);
  const half = /\s*([ap])\.?\s?m\.?$/i.exec(text);
  if (half) text = text.slice(0, half.index);
  const parts = /^(\d{1,2})[:.](\d{2})(?:[:.](\d{2})(?:[.,:]\d+)?)?$/.exec(text) ?? /^(\d{1,2}):(\d{1,2}):(\d{1,2})$/.exec(text) ?? /^(\d{1,2})(\d{2})(\d{2})$/.exec(text);
  let [hour, minute, second] = parts ? [Number(parts[1]), Number(parts[2]), Number(parts[3] ?? 0)] : [NaN, NaN, NaN];
  if (!parts && /^0?\.\d+$/.test(text) && !half) {
    // A time of day as Excel keeps it: a part of one day.
    const seconds = Math.min(86_399, Math.round(Number(text) * 86_400));
    [hour, minute, second] = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60];
  }
  if (half && (hour < 1 || hour > 12)) return null;
  if (half) hour = (hour % 12) + (half[1]!.toLowerCase() === 'p' ? 12 : 0);
  if (!(hour < 24 && minute < 60 && second < 60)) return null;
  return { hour, minute, second, ...(offset && { offset: offset[1]!.trim() }) };
}

export type WhenReading = { utc: Date; local: string; hasTime: boolean; open: boolean } | { problem: string };

const MINUTES = /^(?:UTC|GMT)?\s*([+-])(\d{1,2}):?([0-5]\d)?$/i;

/** The moment on the clock of `zone`: "Asia/Kolkata", "UTC+5:30" or any other name luxon knows. */
function moment(day: Day, clock: Clock, zone: string, offset: string | undefined): number | null {
  const wall = Date.UTC(day.year, day.month - 1, day.day, clock.hour, clock.minute, clock.second);
  if (offset ? offset.toUpperCase() === 'IST' : zone === 'Asia/Kolkata') return wall - IST_MS;
  const [, sign, hours, minutes = '00'] = MINUTES.exec(offset ?? zone) ?? [];
  if (sign) return Number(hours) > 14 ? null : wall - (sign === '-' ? -1 : 1) * (Number(hours) * 60 + Number(minutes)) * 60_000;
  if (offset || zone === 'UTC') return wall;
  const at = DateTime.fromObject({ ...day, ...clock }, { zone });
  return at.isValid ? at.toMillis() : null;
}

/** `time` comes from a column of its own; left out when the table has none. */
export function readWhen(date: string, time: string | undefined, reading: DateReading, zone = 'Asia/Kolkata', now = Date.now()): WhenReading {
  const text = date.trim().replace(/\s+/g, ' ');
  const local = [text, time?.trim()].filter(Boolean).join(' ');
  if (text === '') return { problem: 'There is no date in this row' };
  const found = dayAtFront(text, reading);
  const isDay = found && found.day.month >= 1 && found.day.month <= 12 && found.day.day >= 1
    && found.day.day <= new Date(Date.UTC(found.day.year, found.day.month, 0)).getUTCDate();
  if (!found || !isDay) {
    const swapped = found && found.day.month > 12 && found.day.day <= 12;
    return { problem: `${swapped ? 'The month would be over 12, read this way' : 'The date was not understood'}: ${text}` };
  }
  let clock = clockOf(found.rest);
  if (clock === null) return { problem: `The date was not understood: ${text}` };
  if (time?.trim()) {
    // Some lists write the day again in front of the time.
    const alone = clockOf(time);
    const again = alone ? null : dayAtFront(time.trim(), { order: reading.order });
    const own = alone ?? (again && clockOf(again.rest));
    if (!own) return { problem: `The time was not understood: ${time.trim()}` };
    if (again && Date.UTC(again.day.year, again.day.month, again.day.day) !== Date.UTC(found.day.year, found.day.month, found.day.day) && again.day.year >= FIRST_YEAR) {
      return { problem: `The two columns name different days: ${local}` };
    }
    if (clock && clock.hour * 3600 + clock.minute * 60 + clock.second !== 0 && (clock.hour !== own.hour || clock.minute !== own.minute)) {
      return { problem: `The two columns name different times: ${local}` };
    }
    clock = { ...own, offset: own.offset ?? clock?.offset };
  }
  const at = moment(found.day, clock ?? { hour: 0, minute: 0, second: 0 }, zone, clock?.offset);
  if (at === null) return { problem: `The time zone was not understood: ${local}` };
  if (found.day.year < FIRST_YEAR) return { problem: `The date lies before ${FIRST_YEAR}: ${text}` };
  // A clock abroad can be a day ahead of ours, no more.
  if (at > now + DAY_MS) return { problem: `The date lies in the future: ${text}` };
  return { utc: new Date(at), local, hasTime: clock !== undefined, open: Boolean(found.open) && !reading.settled };
}

// --- one order for a whole column ---

export interface ColumnDates {
  reading: Required<DateReading>;
  /** MONTH_FIRST: some days can only be read month first, none only day first. MIXED: some of each. */
  question: 'MONTH_FIRST' | 'MIXED' | null;
  /** A value that can only be month first. */
  example: string | null;
  /** Excel has probably swapped day and month: see `swapped`. */
  swapped: boolean;
}

/** Looks at every date of a column, one after the other, so that a long table need not be held in memory. */
export class DateColumn {
  private dayFirst = 0;
  private monthFirst = 0;
  private serials = 0;
  private others = 0;
  /** Stored as a date by Excel, and its day could be a month. */
  private storedLow = 0;
  private storedHigh = 0;
  private written = 0;
  private example: string | null = null;
  /** What stood first and second in the days that can be read both ways. */
  private readonly firsts = new Set<number>();
  private readonly seconds = new Set<number>();

  add(raw: string): void {
    const text = raw.trim();
    if (/^\d{5}(?:\.\d+)?$/.test(text)) {
      const serial = Number(text);
      if (serial >= 25_569 && serial < 73_051) this.serials++;
      else this.others++;
      return;
    }
    const stored = /^\d{4}-\d\d-(\d\d)/.exec(text);
    if (stored) {
      Number(stored[1]) > 12 ? this.storedHigh++ : this.storedLow++;
      return;
    }
    const parts = /^(\d{1,2})\s?[-/.]\s?(\d{1,2})\s?[-/.]\s?\d{2,4}(?!\d)/.exec(text);
    if (!parts) {
      if (/^\d{4,}$/.test(text)) this.others++;
      return;
    }
    const [a, b] = [Number(parts[1]), Number(parts[2])];
    this.written++;
    this.others++;
    this.firsts.add(a);
    this.seconds.add(b);
    if (a > 12 && b <= 12) this.dayFirst++;
    if (b > 12 && a <= 12) {
      this.monthFirst++;
      this.example ??= text;
    }
  }

  /** 06/09, 07/09, 08/09 are three days running. Read month first they would be the ninth of three months and no other day. */
  private get runsByDay(): boolean {
    return this.firsts.size >= 3 && this.firsts.size >= this.seconds.size * 3;
  }

  /** `chosen` is what the officer said. */
  dates(chosen?: DateOrder): ColumnDates {
    const question = this.monthFirst === 0 ? null : this.dayFirst === 0 ? 'MONTH_FIRST' : 'MIXED';
    return {
      reading: {
        order: chosen ?? (question === 'MONTH_FIRST' ? 'MDY' : 'DMY'), serials: this.serials > this.others,
        settled: chosen !== undefined || (question === null ? this.dayFirst > 0 || this.runsByDay : question === 'MONTH_FIRST'),
      },
      question, example: this.example,
      swapped: this.storedLow > 0 && this.storedHigh === 0 && this.written > 0 && this.dayFirst === this.written,
    };
  }
}
