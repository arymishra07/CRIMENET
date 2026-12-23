import { DAY_MS, dayStart } from '@/lib/ist';

export interface Period { from: number; to: number }

/** The days in the address as the server wants them: whole days in India, the last one included. */
export function askedPeriod(from: string, to: string): { from?: string; to?: string } {
  return {
    ...(from && { from: dayStart(from).toISOString() }),
    ...(to && { to: new Date(dayStart(to).getTime() + DAY_MS - 1).toISOString() }),
  };
}

/**
 * The period that the map shows. Without a choice it begins the day before the first located case,
 * so that a case of last year is on the map when it opens, and ends now.
 */
export function shownPeriod(asked: { from?: string; to?: string }, span: { first: string; last: string } | null, now: number): Period {
  const first = span ? Math.min(now, Date.parse(span.first)) : now;
  const last = span ? Math.max(now, Date.parse(span.last)) : now;
  if (asked.from) {
    const from = Date.parse(asked.from);
    return { from, to: asked.to ? Date.parse(asked.to) : Math.max(last, from + DAY_MS) };
  }
  const to = asked.to ? Date.parse(asked.to) : last;
  return { from: Math.min(first, to) - DAY_MS, to };
}
