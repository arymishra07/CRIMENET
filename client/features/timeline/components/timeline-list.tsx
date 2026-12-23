'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { count, dayStart, istDay, some } from '@/lib/ist';
import { byDay } from '../lib/days';
import type { TimelineEvent } from '../types';
import { TimelineEventCard } from './timeline-event-card';

const STEP = 100;

/** The events under their days. A long list grows on demand, so that thousands of lines do not stop the page. */
export function TimelineList({ events, onOpenFile, onAround }: {
  events: TimelineEvent[];
  onOpenFile: (evidenceId: string) => void;
  onAround?: (event: TimelineEvent) => void;
}) {
  const [shown, setShown] = useState(STEP);
  const left = events.length - shown;
  return (
    <div className="space-y-4">
      {byDay(events.slice(0, shown)).map(({ day, events: ofDay }) => (
        <section key={`${day}-${ofDay[0]!.id}`} aria-label={istDay(dayStart(day))}>
          <h4 className="mb-1.5 text-[13px] font-semibold text-muted-foreground">{istDay(dayStart(day))}</h4>
          <ul className="divide-y rounded-lg border bg-card">
            {ofDay.map((event) => <TimelineEventCard key={event.id} event={event} onOpenFile={onOpenFile} onAround={onAround} />)}
          </ul>
        </section>
      ))}
      {left > 0 && (
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="outline" onClick={() => setShown((n) => n + STEP)}>Show {count(Math.min(STEP, left))} more</Button>
          <span className="text-sm text-muted-foreground">{some(left, 'event')} below this one.</span>
        </div>
      )}
    </div>
  );
}
