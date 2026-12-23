/**
 * Times as an officer reads them: stored in UTC, shown in Indian time as `23 Dec 2026, 06:24`.
 * India has one zone and no summer time, so this is arithmetic. The browser's own words are not
 * used: one writes "Sept", another "23-Dec-2026".
 */
const OFFSET = 330 * 60_000;
export const DAY_MS = 86_400_000;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const NOT_RECORDED = 'Not recorded';

type Moment = string | number | Date | null | undefined;

const two = (n: number) => String(n).padStart(2, '0');

function inIndia(value: Moment): Date | null {
  if (value === null || value === undefined || value === '') return null;
  const at = new Date(value).getTime();
  return Number.isNaN(at) ? null : new Date(at + OFFSET);
}

/** 23 Dec 2026 */
export function istDay(value: Moment): string {
  const d = inIndia(value);
  return d ? `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}` : NOT_RECORDED;
}

/** 06:24 */
export function istClock(value: Moment): string {
  const d = inIndia(value);
  return d ? `${two(d.getUTCHours())}:${two(d.getUTCMinutes())}` : NOT_RECORDED;
}

/** 23 Dec 2026, 06:24 */
export function istTime(value: Moment): string {
  return inIndia(value) ? `${istDay(value)}, ${istClock(value)}` : NOT_RECORDED;
}

/** A paper that gives only the day is stored as the start of that day in India. It must not say 00:00. */
export const istDayOrTime = (value: Moment) => (istClock(value) === '00:00' ? istDay(value) : istTime(value));

/** The day in India as `2026-12-23`, the form of a date field and of the server's daily counts. */
export function istDayKey(value: Moment): string {
  return inIndia(value)?.toISOString().slice(0, 10) ?? '';
}

/** The moment `2026-12-23` begins in India. */
export const dayStart = (key: string) => new Date(Date.parse(`${key}T00:00:00Z`) - OFFSET);

/** `2026-12-23T06:24` for a date and time field, and back. */
export const istField = (value: Moment) => inIndia(value)?.toISOString().slice(0, 16) ?? '';
export function fromIstField(field: string): Date | null {
  const at = Date.parse(`${field.slice(0, 16)}:00Z`);
  return field && !Number.isNaN(at) ? new Date(at - OFFSET) : null;
}

/** From one day to another, without saying the same twice: `9 to 12 Jul 2012`. */
export function istSpan(from: Moment, to: Moment): string {
  const [a, b] = [istDay(from), istDay(to)];
  if (a === b) return a;
  const [dayA, monthA, yearA] = a.split(' ');
  const [, monthB, yearB] = b.split(' ');
  if (yearA !== yearB) return `${a} to ${b}`;
  return monthA === monthB ? `${dayA} to ${b}` : `${dayA} ${monthA} to ${b}`;
}

/** 1 h 12 min, 4 min 20 s, 35 s */
export function lengthOfTime(seconds: number): string {
  const [h, m, s] = [Math.floor(seconds / 3600), Math.floor((seconds % 3600) / 60), Math.round(seconds % 60)];
  if (h > 0) return m > 0 ? `${h} h ${m} min` : `${h} h`;
  if (m > 0) return s > 0 ? `${m} min ${s} s` : `${m} min`;
  return `${s} s`;
}

/** Numbers in Indian grouping: 1,00,000. */
export const count = (n: number) => n.toLocaleString('en-IN');
export const some = (n: number, one: string, many = `${one}s`) => `${count(n)} ${n === 1 ? one : many}`;
