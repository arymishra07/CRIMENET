'use client';

import { useState } from 'react';
import { ArrowDownUp, Loader2, Search } from 'lucide-react';
import { SourceSheet } from '@/components/record-source';
import { DayField } from '@/components/records/day-field';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ErrorState, LoadingState } from '@/features/cases/components/states';
import { count, DAY_MS, dayStart, istDayKey, istSpan, istTime, some } from '@/lib/ist';
import { useCaseTimeline } from '../api/use-timeline';
import { axisOf, barsOf, gapsOf, hourBars, laneOf, LANES, type Lane } from '../lib/days';
import type { CaseTimeline, TimelineCut, TimelineEvent, TimelineWindow } from '../types';
import { LANE_NAMES, TimelineBars } from './timeline-bars';
import { TimelineExport } from './timeline-export';
import { TimelineList } from './timeline-list';

const CUT_WORDS: Record<TimelineCut['kind'], string> = { call: 'calls and messages', transfer: 'transfers', file: 'files', journal: 'journal entries' };
/** Up to this many days are shown by the hour as well. */
const DAYS_BY_THE_HOUR = 3;
const GAPS_NAMED = 5;
const HALF_HOUR = 30 * 60_000;

const wholeDays = (window: TimelineWindow): TimelineWindow => ({
  from: dayStart(istDayKey(window.from)),
  to: new Date(dayStart(istDayKey(new Date(window.to.getTime() - 1))).getTime() + DAY_MS),
});
const within = (event: TimelineEvent, window: TimelineWindow | null) => {
  if (!window) return true;
  const at = Date.parse(event.timestamp);
  return at >= window.from.getTime() && at < window.to.getTime();
};
const isWhole = (window: TimelineWindow) => wholeDays(window).from.getTime() === window.from.getTime() && wholeDays(window).to.getTime() === window.to.getTime();
const inWords = (window: TimelineWindow) =>
  isWhole(window) ? istSpan(window.from, new Date(window.to.getTime() - 1)) : `${istTime(window.from)} to ${istTime(window.to)}`;

/** Everything recorded on a case in the order it happened: calls, messages, transfers and the journal. */
export function UnifiedTimeline({ caseId }: { caseId?: string }) {
  const { data, error, isPending, refetch } = useCaseTimeline(caseId);
  if (!caseId) return <p className="text-sm text-muted-foreground">Open a case to see its timeline.</p>;
  if (isPending) return <LoadingState label="Putting the records in order..." />;
  if (error || !data) return <ErrorState title="The timeline could not be loaded." message={error?.message} onRetry={() => void refetch()} />;
  if (data.events.length === 0) {
    return (
      <div className="rounded-xl border bg-card px-6 py-12 text-center">
        <h3 className="text-base font-semibold">Nothing on the timeline yet</h3>
        <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">
          It fills with the calls, messages and transfers of the files on this case. Add a call record or a bank statement under Evidence and import its rows.
        </p>
      </div>
    );
  }
  return <Timeline caseId={caseId} whole={data} />;
}

function Timeline({ caseId, whole }: { caseId: string; whole: CaseTimeline }) {
  const [window, setWindow] = useState<TimelineWindow | null>(null);
  const [hidden, setHidden] = useState<ReadonlySet<Lane>>(new Set());
  const [withFiles, setWithFiles] = useState(false);
  const [words, setWords] = useState('');
  const [newestFirst, setNewestFirst] = useState(false);
  const [openFile, setOpenFile] = useState<string | null>(null);

  const days = whole.days ?? [];
  const axis = axisOf(days);
  const present = LANES.filter((lane) => days.some((day) => day[lane] > 0));
  const lanes = present.filter((lane) => !hidden.has(lane));

  // The first answer holds the newest of each kind. If something was left out of it, the days chosen are asked for again.
  const isCut = whole.cut.length > 0;
  const chosen = useCaseTimeline(isCut && window ? caseId : undefined, window);
  const span = window ?? axis;
  const hours = span && span.to.getTime() - span.from.getTime() <= DAYS_BY_THE_HOUR * DAY_MS ? wholeDays(span) : null;
  const ofHours = useCaseTimeline(isCut && hours ? caseId : undefined, hours);
  const inHours = isCut ? ofHours.data : whole;
  const shown = isCut && window ? chosen.data : whole;
  const waiting = isCut && window !== null && (chosen.isPending || chosen.isPlaceholderData);

  const text = words.trim().toLowerCase();
  const events = (shown?.events ?? []).filter((event) => {
    const lane = laneOf(event);
    if (lane ? hidden.has(lane) : !withFiles && days.length > 0) return false;
    if (!within(event, window)) return false;
    return !text || [event.title, event.summary, event.provenance?.sourceTitle].some((part) => part?.toLowerCase().includes(text));
  });
  const listed = newestFirst ? [...events].reverse() : events;
  const cut = (shown?.cut ?? []).filter((c) => c.kind !== 'file' || withFiles);

  const toggle = (lane: Lane) => setHidden((old) => {
    const next = new Set(old);
    if (!next.delete(lane)) next.add(lane);
    return next;
  });
  const setDay = (end: 'from' | 'to', key: string) => {
    if (!key || !axis) return;
    const now = wholeDays(window ?? axis);
    const next = end === 'from' ? { ...now, from: dayStart(key) } : { ...now, to: new Date(dayStart(key).getTime() + DAY_MS) };
    // The other end moves along instead of leaving an empty choice.
    if (next.from >= next.to) next[end === 'from' ? 'to' : 'from'] = end === 'from' ? new Date(next.from.getTime() + DAY_MS) : dayStart(key);
    setWindow(next);
  };

  return (
    <section aria-label="Timeline" className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-base font-semibold">Timeline</h3>
        <TimelineExport caseId={caseId} />
      </div>

      {axis && (
        <div className="space-y-4 rounded-xl border bg-card p-4">
          <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
            <DayField label="From" value={istDayKey((window ?? axis).from)} onChange={(key) => setDay('from', key)} />
            <DayField label="To" value={istDayKey(new Date((window ?? axis).to.getTime() - 1))} onChange={(key) => setDay('to', key)} />
            {window && <Button variant="outline" onClick={() => setWindow(null)}>Show all days</Button>}
            <div role="group" aria-label="Kinds of record" className="flex flex-wrap gap-1.5 sm:ml-auto">
              {present.map((lane) => (
                <Button key={lane} size="sm" variant={hidden.has(lane) ? 'ghost' : 'secondary'} aria-pressed={!hidden.has(lane)}
                  className={hidden.has(lane) ? 'text-muted-foreground line-through' : ''} onClick={() => toggle(lane)}>{LANE_NAMES[lane]}</Button>
              ))}
            </div>
          </div>
          <Days days={days} axis={axis} lanes={lanes} window={window} onWindow={setWindow} />
          {hours && inHours && !inHours.cut.some((c) => c.kind !== 'file') && (
            <div className="space-y-2 border-t pt-4">
              <p className="text-sm font-medium">By the hour, {istSpan(hours.from, new Date(hours.to.getTime() - 1))}</p>
              <TimelineBars unit="hour" label="Records by the hour" lanes={lanes} window={window} onWindow={(next) => setWindow(next ?? hours)}
                bars={hourBars(inHours.events, hours)} />
              {inHours.events.some((event) => event.dateOnly && within(event, hours)) && (
                <p className="text-sm text-muted-foreground">Transfers whose statement gives no time of day are in the list and not in these bars.</p>
              )}
            </div>
          )}
          <Gaps days={days} lanes={lanes} />
        </div>
      )}

      {whole.files && days.length > 0 && (
        <p className="text-sm text-muted-foreground">
          {some(whole.files.count, 'file was', 'files were')} added {whole.files.count > 1 ? 'from' : 'on'} {istSpan(whole.files.first, whole.files.last)}. That is when they came to this case, not when something happened.{' '}
          <Button variant="link" size="xs" className="h-auto px-0" onClick={() => setWithFiles((on) => !on)}>{withFiles ? 'Leave them out of the list' : 'Show them in the list'}</Button>
        </p>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <label className="relative min-w-0 flex-1 basis-56 sm:max-w-xs">
          <span className="sr-only">Find in these events</span>
          <Search aria-hidden="true" className="absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input type="search" value={words} onChange={(event) => setWords(event.target.value)} placeholder="Number, amount or file name" className="pl-8" />
        </label>
        <Button variant="ghost" size="sm" onClick={() => setNewestFirst((on) => !on)}><ArrowDownUp />{newestFirst ? 'Newest first' : 'Oldest first'}</Button>
        <p role="status" className="text-sm text-muted-foreground">
          {waiting && <Loader2 aria-hidden="true" className="mr-1.5 inline size-3.5 animate-spin" />}
          {waiting ? 'Getting the records of these days...' : `${some(events.length, 'event')}${window ? `, ${inWords(window)}` : ''}`}
        </p>
      </div>

      {chosen.error && window && <ErrorState title="The records of these days could not be loaded." message={chosen.error.message} onRetry={() => void chosen.refetch()} />}
      {!waiting && cut.map((c) => (
        <p key={c.kind} role="note" className="rounded-lg border border-dashed px-3 py-2 text-sm">
          Only the newest {count(c.shown)} of {count(c.total)} {CUT_WORDS[c.kind]} {window ? 'of this time ' : ''}are listed, from {istTime(c.from)}. Choose {window ? 'a shorter time' : 'fewer days'} to see the others.
        </p>
      ))}

      {listed.length > 0 ? (
        <TimelineList key={`${window?.from.getTime()}-${window?.to.getTime()}-${newestFirst}-${text}`} events={listed} onOpenFile={setOpenFile}
          onAround={(event) => {
            const at = Date.parse(event.timestamp);
            setWindow({ from: new Date(at - HALF_HOUR), to: new Date(at + HALF_HOUR) });
          }} />
      ) : !waiting && !chosen.error && (
        <p className="rounded-lg border bg-card px-4 py-8 text-center text-sm text-muted-foreground">
          {text ? `Nothing here contains "${words.trim()}".` : window ? `No record from ${inWords(window)}.` : 'Every kind of record is switched off above.'}
        </p>
      )}
      <SourceSheet evidenceId={openFile} onClose={() => setOpenFile(null)} />
    </section>
  );
}

function Days({ days, axis, lanes, window, onWindow }: {
  days: NonNullable<CaseTimeline['days']>;
  axis: TimelineWindow;
  lanes: Lane[];
  window: TimelineWindow | null;
  onWindow: (window: TimelineWindow | null) => void;
}) {
  const { bars, daysPerBar } = barsOf(days, axis);
  const journalOutside = lanes.includes('journal') ? days.filter((day) => day.journal > 0 && !within({ timestamp: dayStart(day.day).toISOString() } as TimelineEvent, axis)).reduce((sum, day) => sum + day.journal, 0) : 0;
  return (
    <div className="space-y-2">
      <TimelineBars unit="day" label="Records by day" bars={bars} lanes={lanes.filter((lane) => bars.some((bar) => bar.counts[lane] > 0))} window={window} onWindow={onWindow} />
      {daysPerBar > 1 && <p className="text-sm text-muted-foreground">One bar stands for {daysPerBar} days.</p>}
      {journalOutside > 0 && <p className="text-sm text-muted-foreground">{some(journalOutside, 'journal entry was', 'journal entries were')} written on other days and {journalOutside === 1 ? 'is' : 'are'} only in the list.</p>}
    </div>
  );
}

/** What is missing matters as much as what is there, but it may only be missing from the files. */
function Gaps({ days, lanes }: { days: NonNullable<CaseTimeline['days']>; lanes: Lane[] }) {
  const gaps = gapsOf(days, lanes);
  if (gaps.length === 0) return null;
  const rest = gaps.length - GAPS_NAMED;
  const kinds = lanes.filter((lane) => lane !== 'journal').map((lane) => LANE_NAMES[lane].toLowerCase());
  return (
    <div className="space-y-1 border-t pt-3 text-sm">
      <p className="font-medium">Days without {kinds.join(' or ')}</p>
      <ul className="flex flex-wrap gap-x-4 gap-y-1 tabular-nums">
        {gaps.slice(0, GAPS_NAMED).map((gap) => <li key={gap.from.getTime()}>{istSpan(gap.from, gap.to)} ({count(gap.days)} days)</li>)}
        {rest > 0 && <li className="text-muted-foreground">and {some(rest, 'shorter one')}</li>}
      </ul>
      <p className="text-muted-foreground">The phone or the account may have been quiet, or the files do not cover these days.</p>
    </div>
  );
}

export default UnifiedTimeline;
