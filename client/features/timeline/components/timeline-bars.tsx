'use client';

import { Slider } from '@/components/ui/slider';
import { count, istClock, istDay, istSpan, some } from '@/lib/ist';
import { cn } from '@/lib/utils';
import type { Bar, Lane } from '../lib/days';
import type { TimelineWindow } from '../types';

export const LANE_NAMES: Record<Lane, string> = { call: 'Calls', message: 'Messages', transaction: 'Transfers', journal: 'Journal' };

const ONE: Record<Lane, [string, string]> = { call: ['call', 'calls'], message: ['message', 'messages'], transaction: ['transfer', 'transfers'], journal: ['journal entry', 'journal entries'] };

const inside = (bar: Bar, window: TimelineWindow | null) => !window || (bar.from < window.to && bar.to > window.from);

/** One row of bars for each kind that has any, over one time axis. The colour only says what is chosen. */
export function TimelineBars({ bars, unit, lanes, window, onWindow, label }: {
  bars: Bar[];
  unit: 'day' | 'hour';
  lanes: Lane[];
  window: TimelineWindow | null;
  onWindow: (window: TimelineWindow | null) => void;
  label: string;
}) {
  if (bars.length === 0 || lanes.length === 0) return null;
  const nameOf = (bar: Bar) =>
    unit === 'hour' ? `${istDay(bar.from)}, ${istClock(bar.from)} to ${istClock(bar.to)}` : istSpan(bar.from, new Date(bar.to.getTime() - 1));
  const firstOf = window ? bars.findIndex((bar) => inside(bar, window)) : 0;
  const chosen = window ? bars.filter((bar) => inside(bar, window)).length : bars.length;
  const range = [Math.max(firstOf, 0), Math.max(firstOf, 0) + chosen];

  return (
    <div role="group" aria-label={label} className="relative grid grid-cols-[4.75rem_minmax(0,1fr)] gap-x-2 gap-y-1 sm:grid-cols-[6rem_minmax(0,1fr)]">
      {lanes.map((lane) => {
        const most = Math.max(1, ...bars.map((bar) => bar.counts[lane]));
        const all = bars.reduce((sum, bar) => sum + bar.counts[lane], 0);
        return (
          <div key={lane} className="contents">
            <span className="self-end text-xs leading-4 text-muted-foreground"><span className="text-foreground">{LANE_NAMES[lane]}</span> {count(all)}</span>
            <div className="flex h-8 items-end gap-px border-b" aria-hidden="true">
              {bars.map((bar) => (
                <span key={bar.from.getTime()}
                  className={cn('min-w-0 flex-1 rounded-t-[1px]', bar.counts[lane] === 0 ? '' : inside(bar, window) ? 'bg-primary' : 'bg-muted-foreground/35')}
                  style={{ height: bar.counts[lane] === 0 ? 0 : `${Math.max(8, (bar.counts[lane] / most) * 100)}%` }} />
              ))}
            </div>
          </div>
        );
      })}
      {/* One target for each column, over all rows. The keyboard has the two handles below. */}
      <div className="pointer-events-none col-start-2 row-start-1 flex gap-px" style={{ gridRowEnd: lanes.length + 1 }}>
        {bars.map((bar) => {
          const parts = lanes.filter((lane) => bar.counts[lane] > 0).map((lane) => some(bar.counts[lane], ...ONE[lane]));
          const name = `${nameOf(bar)}: ${parts.join(', ') || 'nothing recorded'}`;
          return (
            <button key={bar.from.getTime()} type="button" tabIndex={-1} title={name} aria-label={name} onClick={() => onWindow({ from: bar.from, to: bar.to })}
              className="pointer-events-auto min-w-0 flex-1 rounded-sm hover:bg-foreground/10" />
          );
        })}
      </div>
      <div className="col-start-2 pt-1.5">
        <Slider aria-label={unit === 'hour' ? 'Hours shown' : 'Days shown'} min={0} max={bars.length} step={1} minStepsBetweenValues={1} value={range}
          onValueChange={(value) => {
            const [a, b] = value as readonly number[];
            if (a === undefined || b === undefined || b <= a) return;
            onWindow(a === 0 && b === bars.length ? null : { from: bars[a]!.from, to: bars[b - 1]!.to });
          }} />
        <div className="mt-1.5 flex justify-between text-xs tabular-nums text-muted-foreground">
          <span>{unit === 'hour' ? istClock(bars[0]!.from) : istDay(bars[0]!.from)}</span>
          <span>{unit === 'hour' ? istClock(bars.at(-1)!.to) : istDay(new Date(bars.at(-1)!.to.getTime() - 1))}</span>
        </div>
      </div>
    </div>
  );
}
