import { DAY_MS, dayStart, istDayKey } from '@/lib/ist';
import type { CaseDay, TimelineEvent, TimelineWindow } from '../types';

export const LANES = ['call', 'message', 'transaction', 'journal'] as const;
export type Lane = (typeof LANES)[number];

export interface Bar extends TimelineWindow {
  counts: Record<Lane, number>;
}

export interface Gap {
  /** The first and the last day without a record. */
  from: Date;
  to: Date;
  days: number;
}

const HOUR_MS = 3_600_000;
/** More bars than this cannot be told apart, so days are put together. */
const MOST_BARS = 120;
const none = (): Record<Lane, number> => ({ call: 0, message: 0, transaction: 0, journal: 0 });
const isRecord = (day: CaseDay) => day.call + day.message + day.transaction > 0;

/**
 * The days the time bar covers: those with calls, messages or transfers. A journal entry is written,
 * and a file is added, years after what happened, and would push everything else into one corner.
 */
export function axisOf(days: CaseDay[]): TimelineWindow | null {
  const shown = days.some(isRecord) ? days.filter(isRecord) : days;
  if (shown.length === 0) return null;
  const [first, last] = [dayStart(shown[0]!.day), dayStart(shown.at(-1)!.day)];
  // One day alone would fill the whole width and say nothing about before and after.
  const room = shown.length === 1 ? DAY_MS : 0;
  return { from: new Date(first.getTime() - room), to: new Date(last.getTime() + DAY_MS + room) };
}

export function barsOf(days: CaseDay[], axis: TimelineWindow): { bars: Bar[]; daysPerBar: number } {
  const span = Math.round((axis.to.getTime() - axis.from.getTime()) / DAY_MS);
  const daysPerBar = Math.ceil(span / MOST_BARS);
  const width = daysPerBar * DAY_MS;
  const bars = Array.from({ length: Math.ceil(span / daysPerBar) }, (_, i): Bar => ({
    from: new Date(axis.from.getTime() + i * width),
    to: new Date(Math.min(axis.from.getTime() + (i + 1) * width, axis.to.getTime())),
    counts: none(),
  }));
  for (const day of days) {
    const bar = bars[Math.floor((dayStart(day.day).getTime() - axis.from.getTime()) / width)];
    if (bar) for (const lane of LANES) bar.counts[lane] += day[lane];
  }
  return { bars, daysPerBar };
}

export const laneOf = (event: TimelineEvent): Lane | null =>
  event.type === 'evidence_upload' ? null : event.type === 'note' || event.type === 'decision' ? 'journal' : event.type;

/** The hours of a few days, from the events themselves. A transfer without a time of day has no hour. */
export function hourBars(events: TimelineEvent[], window: TimelineWindow): Bar[] {
  const start = window.from.getTime();
  const bars = Array.from({ length: Math.max(0, Math.ceil((window.to.getTime() - start) / HOUR_MS)) }, (_, i): Bar => ({
    from: new Date(start + i * HOUR_MS), to: new Date(start + (i + 1) * HOUR_MS), counts: none(),
  }));
  for (const event of events) {
    const lane = laneOf(event);
    const bar = bars[Math.floor((Date.parse(event.timestamp) - start) / HOUR_MS)];
    if (lane && bar && !event.dateOnly) bar.counts[lane]++;
  }
  return bars;
}

/**
 * Days without a record between days that have some. The count of each day comes from all records of
 * the case, so a gap is never only what was left out of the list. Uploads and the journal do not count.
 */
export function gapsOf(days: CaseDay[], lanes: Lane[], atLeast = 3): Gap[] {
  const kept = days.filter((day) => lanes.some((lane) => lane !== 'journal' && day[lane] > 0));
  return kept.slice(1).flatMap((day, i) => {
    const from = dayStart(kept[i]!.day).getTime() + DAY_MS;
    const to = dayStart(day.day).getTime() - DAY_MS;
    const length = Math.round((to - from) / DAY_MS) + 1;
    return length >= atLeast ? [{ from: new Date(from), to: new Date(to), days: length }] : [];
  }).sort((a, b) => b.days - a.days);
}

export interface EventDay {
  day: string;
  events: TimelineEvent[];
}

/** The events under the heading of their day in India, in the order they came. */
export function byDay(events: TimelineEvent[]): EventDay[] {
  const days: EventDay[] = [];
  for (const event of events) {
    const day = istDayKey(event.timestamp);
    if (days.at(-1)?.day === day) days.at(-1)!.events.push(event);
    else days.push({ day, events: [event] });
  }
  return days;
}
