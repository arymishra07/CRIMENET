import { DAY_MS, dayStart, fromIstField, istField } from '@/lib/ist';

/** Reads and writes what is chosen on the screen. It stands in the address. */
export type Get = (key: string) => string;
export type Choose = (changes: Record<string, string | null | undefined>) => void;

/** The filter of the list of calls, as it stands in the address. Times are Indian time. */
const CALL_KEYS = ['of', 'other', 'way', 'kind', 'from', 'to', 'night', 'cell', 'circle', 'sort', 'page'] as const;
export type CallChoice = Partial<Record<(typeof CALL_KEYS)[number], string>>;

/** Opens the list of calls with this filter and nothing left over from the last one. */
export const callsAddress = (choice: CallChoice): Record<string, string | null> => ({
  tab: 'calls', ...Object.fromEntries(CALL_KEYS.map((key) => [key, choice[key] ?? null])),
});

const SORTS: Record<string, { sort: string; order: string }> = {
  oldest: { sort: 'time', order: 'asc' },
  longest: { sort: 'duration', order: 'desc' },
};

/** What the server is asked for. Its times are UTC, and `to` is the first moment that is no longer wanted. */
export function callQuery(get: Get): Record<string, string> {
  const query: Record<string, string> = {};
  const put = (key: string, value: string | null | undefined) => { if (value) query[key] = value; };
  put('number', get('of'));
  put('other', get('of') && get('other'));
  put('way', get('of') && get('way'));
  put('kind', get('kind'));
  put('from', fromIstField(get('from'))?.toISOString());
  put('to', fromIstField(get('to'))?.toISOString());
  put('night', get('night'));
  put('cell', get('of') && get('cell'));
  put('circle', get('circle'));
  const sort = SORTS[get('sort')];
  if (sort) Object.assign(query, sort);
  return query;
}

/** From the minute of the first to the minute after the last, so that both are inside. */
export const around = (first: string, last: string): Pick<CallChoice, 'from' | 'to'> => ({
  from: istField(first), to: istField(new Date(Date.parse(last) + 60_000)),
});

export const wholeDay = (day: string): Pick<CallChoice, 'from' | 'to'> => ({
  from: `${day}T00:00`, to: istField(new Date(dayStart(day).getTime() + DAY_MS)),
});

/** The days chosen for the analyses of a number. Both are part of it. */
export function daysOf(get: Get): { range?: { start?: string; end?: string } } {
  const [since, until] = [get('since'), get('until')];
  if (!since && !until) return {};
  return {
    range: {
      ...(since && { start: dayStart(since).toISOString() }),
      ...(until && { end: new Date(dayStart(until).getTime() + DAY_MS - 1).toISOString() }),
    },
  };
}

/** A tower as the server takes it. */
export const towerKey = (cell: { cellId: string; lac: string | null }) => (cell.lac ? `${cell.cellId}:${cell.lac}` : cell.cellId);
export const towerName = (cell: { cellId: string | null; lac: string | null }) => (cell.cellId ? `${cell.cellId}${cell.lac ? `, LAC ${cell.lac}` : ''}` : 'No tower in the record');
