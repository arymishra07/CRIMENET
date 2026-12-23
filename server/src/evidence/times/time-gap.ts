/**
 * What is known about the time before a file was uploaded, in words, and what of it nobody has explained yet.
 * The server knows a file only from its upload on. Nothing here may say that a file was or was not changed before.
 */
export type TimeKind = 'TAKEN' | 'DIGITISED' | 'CREATED' | 'CHANGED';

/** One time as it stands inside a file. Anybody can set it. */
export interface FileTime {
  kind: TimeKind;
  field: string;
  written: string;
  /** The clock as written, a day or a day with a time. Null: what is written is no date. */
  local: string | null;
  /** Null: the file names no zone, and none is assumed. */
  offset: string | null;
}

export type ReadingState = 'FOUND' | 'NONE' | 'ERROR' | 'NOT_READ';
export type OpenCode = 'NO_TIME' | 'FUTURE' | 'BEFORE_OFFENCE' | 'LONG_GAP' | 'AFTER_COLLECTION';
export type MarkState = 'NOT_EXPLAINED' | 'EXPLAINED' | 'NOTHING_OPEN' | 'NOT_KNOWN';

export interface Facts {
  uploadedAt: Date;
  offenceAt: Date;
  reading: { state: ReadingState; times: FileTime[]; error: string | null; readAt: Date | null };
  /** Newest first. The newest counts. */
  collections: Array<{ collectedAt: Date | null; collectedBy: string | null; source: string | null; by: string; createdAt: Date }>;
  /** Newest first. */
  explanations: Array<{ codes: string[]; explanation: string; by: string; createdAt: Date }>;
}
export interface GapLimits { gapHours: number; beforeOffenceDays: number }

export interface GapView {
  mark: { state: MarkState; open: Array<{ code: OpenCode; text: string }> };
  /** Who says it: the file about itself, an officer, or this server. */
  lines: Array<{ origin: 'FILE' | 'OFFICER' | 'SERVER'; text: string }>;
  note: string;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** Clocks of phones and servers differ a little. */
export const CLOCK_TOLERANCE = 5 * MINUTE;
/** Where clocks can be: from UTC-12 to UTC+14. */
const EAST = 14 * HOUR;
const WEST = 12 * HOUR;

const NOTE =
  'Anybody can set the times inside a file. This server knows the file from its upload on and cannot say what happened to it before.';
const SAYS: Record<TimeKind, string> = {
  TAKEN: 'it was taken', DIGITISED: 'it was turned into a digital picture', CREATED: 'it was made', CHANGED: 'it was last saved',
};
const MADE_FIRST: TimeKind[] = ['TAKEN', 'DIGITISED', 'CREATED', 'CHANGED'];

const day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const clock = (date: Date) => date.toISOString().slice(11, 16);
const inIndia = (date: Date) => {
  const local = new Date(date.getTime() + 5.5 * HOUR);
  return `${day.format(local)}, ${clock(local)} Indian time`;
};

/** From 10 to 72 hours in hours, longer in whole days. */
function measure(ms: number): [count: number, unit: string] {
  if (ms < HOUR) return [Math.floor(ms / MINUTE), 'minute'];
  if (ms < 3 * DAY) return [Math.floor(ms / HOUR), 'hour'];
  return [Math.floor(ms / DAY), 'day'];
}
export function duration(ms: number): string {
  const [count, unit] = measure(ms);
  return count === 0 ? 'less than a minute' : `${count} ${unit}${count === 1 ? '' : 's'}`;
}

function between(shortest: number, longest: number): string {
  if (duration(shortest) === duration(longest)) return duration(shortest);
  const [low, lowUnit] = measure(shortest);
  const [, highUnit] = measure(longest);
  return `between ${lowUnit === highUnit ? low : duration(shortest)} and ${duration(longest)}`;
}

/** The earliest and the latest moment that a written clock can mean. */
export function momentsOf({ local, offset }: FileTime): { from: number; to: number } | null {
  if (!local) return null;
  const wholeDay = local.length === 10;
  const written = Date.parse(wholeDay ? `${local}T00:00:00Z` : `${local}Z`);
  if (Number.isNaN(written)) return null;
  const end = written + (wholeDay ? DAY - 1000 : 0);
  const parts = offset && /^([+-])(\d\d):(\d\d)$/.exec(offset);
  if (!parts) return { from: written - EAST, to: end + WEST };
  const shift = (parts[1] === '-' ? -1 : 1) * (Number(parts[2]) * HOUR + Number(parts[3]) * MINUTE);
  return { from: written - shift, to: end - shift };
}

export function fileLine(time: FileTime): string {
  if (!time.local || !momentsOf(time)) return `The file says ${SAYS[time.kind]} on "${time.written}", which is no date this server can read.`;
  const local = new Date(time.local.length === 10 ? `${time.local}T00:00:00Z` : `${time.local}Z`);
  const when = `${day.format(local)}${time.local.length === 10 ? '' : `, ${clock(local)}`}`;
  return time.offset ? `The file says ${SAYS[time.kind]} on ${when} (UTC${time.offset}).` : `The file says ${SAYS[time.kind]} on ${when}. It names no time zone.`;
}

function gapWords(from: { from: number; to: number }, uploaded: number): string {
  const shortest = uploaded - from.to;
  const longest = uploaded - from.from;
  if (longest < 0) return `that time is ${between(-longest, -shortest)} after the upload.`;
  if (from.from === from.to) return `${duration(longest)}.`;
  const words = shortest < 0 ? `up to ${duration(longest)}, or that time is after the upload` : between(shortest, longest);
  return `${words}, because the ${from.to - from.from < DAY ? 'time of day' : 'zone'} is not known.`;
}

export function assess(facts: Facts, limits: GapLimits): GapView {
  const { reading, collections, explanations, offenceAt } = facts;
  const uploaded = facts.uploadedAt.getTime();
  const lines: GapView['lines'] = [];
  const found = new Map<OpenCode, string>();
  const open = (code: OpenCode, text: string) => { if (!found.has(code)) found.set(code, text); };
  const limit = limits.gapHours * HOUR;

  const times = [...reading.times].sort((a, b) => MADE_FIRST.indexOf(a.kind) - MADE_FIRST.indexOf(b.kind));
  // The earliest step of its making that can be read: a later save says less about where the file comes from.
  const own = times.find((time) => momentsOf(time));
  if (reading.state === 'NONE') {
    lines.push({ origin: 'FILE', text: 'The file carries no time of its own where this server looks for one.' });
    open('NO_TIME', 'The file carries no time of its own.');
  } else if (reading.state === 'ERROR') {
    lines.push({ origin: 'FILE', text: `The times in the file could not be read${reading.error ? `: ${reading.error}` : '.'}` });
  } else if (reading.state === 'NOT_READ') {
    lines.push({ origin: 'FILE', text: 'The times in the file have not been read yet.' });
  }
  for (const time of times) {
    lines.push({ origin: 'FILE', text: fileLine(time) });
    const moments = momentsOf(time);
    if (!moments) continue;
    if (moments.from > uploaded + CLOCK_TOLERANCE) open('FUTURE', 'A time in the file is later than its upload.');
    if (time !== own) continue;
    lines.push({ origin: 'FILE', text: `From that time to the upload: ${gapWords(moments, uploaded)}` });
    if (moments.to < offenceAt.getTime() - limits.beforeOffenceDays * DAY) {
      open('BEFORE_OFFENCE', `The time in the file is more than ${duration(limits.beforeOffenceDays * DAY)} before the offence.`);
    }
    if (uploaded - moments.from > limit) open('LONG_GAP', `More than ${duration(limit)} may have passed between the time in the file and its upload.`);
  }

  const statement = collections[0];
  if (statement) {
    const { collectedAt, collectedBy, source, by } = statement;
    const parts = [collectedAt && `on ${inIndia(collectedAt)}`, collectedBy && `by ${collectedBy}`, source && `from ${source}`].filter(Boolean);
    lines.push({ origin: 'OFFICER', text: `${by} states: collected ${parts.join(', ')}.` });
    if (collectedAt) {
      const moment = collectedAt.getTime();
      lines.push({ origin: 'OFFICER', text: `From the stated collection to the upload: ${gapWords({ from: moment, to: moment }, uploaded)}` });
      if (moment > uploaded + CLOCK_TOLERANCE) open('FUTURE', 'The stated collection is later than the upload.');
      if (uploaded - moment > limit) open('LONG_GAP', `More than ${duration(limit)} passed between the stated collection and the upload.`);
      if (times.some((time) => (momentsOf(time)?.from ?? -Infinity) > moment + CLOCK_TOLERANCE)) open('AFTER_COLLECTION', 'A time in the file is later than the stated collection.');
    }
  }
  lines.push({ origin: 'SERVER', text: `This server received the file on ${inIndia(facts.uploadedAt)}.` });
  for (const { by, createdAt, explanation } of [...explanations].reverse()) {
    lines.push({ origin: 'OFFICER', text: `${by} explained on ${inIndia(createdAt)}: ${explanation}` });
  }

  // An explanation is about the facts of its moment. What was read or stated afterwards is not explained by it.
  const factsSince = Math.max(statement?.createdAt.getTime() ?? 0, reading.readAt?.getTime() ?? 0);
  const settled = new Set(explanations.filter(({ createdAt }) => createdAt.getTime() >= factsSince).flatMap(({ codes }) => codes));
  const stillOpen = [...found].filter(([code]) => !settled.has(code)).map(([code, text]) => ({ code, text }));
  const state: MarkState = stillOpen.length > 0 ? 'NOT_EXPLAINED'
    : found.size > 0 ? 'EXPLAINED'
    : reading.state === 'ERROR' || reading.state === 'NOT_READ' ? 'NOT_KNOWN'
    : 'NOTHING_OPEN';
  return { mark: { state, open: stillOpen }, lines, note: NOTE };
}
