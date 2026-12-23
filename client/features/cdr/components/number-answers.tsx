'use client';

import type { ReactNode } from 'react';
import { SourceLink } from '@/components/record-source';
import { Answer, Meaning } from '@/components/records/answer';
import { LongTable } from '@/components/records/long-table';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { count, dayStart, istClock, istDay, istTime, lengthOfTime, some } from '@/lib/ist';
import {
  useAnalysis, type BurstRow, type CircleRow, type ConferenceRow, type ContactRow, type DayEnd, type DayRow, type HourCell, type Page, type PlaceRow, type SwapRow,
} from '../api/use-cdr';
import { around, callsAddress, daysOf, towerName, wholeDay, type CallChoice, type Choose, type Get } from '../lib/choices';
import { HourGrid } from './hour-grid';

export interface AskProps {
  caseId: string;
  number: string;
  get: Get;
  choose: Choose;
  onOpenFile: (evidenceId: string) => void;
}

export function CallsButton({ choose, filter, children = 'Show the calls' }: { choose: Choose; filter: CallChoice; children?: ReactNode }) {
  return <Button variant="ghost" size="xs" onClick={() => choose(callsAddress(filter))}>{children}</Button>;
}

export const NumberButton = ({ number, choose }: { number: string; choose: Choose }) => (
  <Button variant="link" size="xs" className="h-auto px-0 font-mono text-[13px]" title="Look at this number" onClick={() => choose({ number, tab: null })}>{number}</Button>
);

const length = (seconds: number | null) => (seconds === null ? 'Not recorded' : lengthOfTime(seconds));

export function Contacts({ caseId, number, get, choose }: AskProps) {
  const asked = useAnalysis<ContactRow>(caseId, 'top-contacts', { target: number, ...daysOf(get) });
  return (
    <>
      <Meaning>
        Everyone this number was in touch with, the most records first. Who called whom is kept apart. The records say which phone was used, not who held it.
        At night means 22:00 to 06:00 Indian time.
      </Meaning>
      <Answer asked={asked} empty="No call or message of this number on these days.">
        {(rows) => (
          <LongTable label="Who it was in touch with" rows={rows} keyOf={(r) => r.counterparty} columns={[
            { head: 'Number', cell: (r) => <NumberButton number={r.counterparty} choose={choose} /> },
            { head: 'Called', figure: true, cell: (r) => count(r.callsMade) },
            { head: 'Was called by', figure: true, cell: (r) => count(r.callsReceived) },
            { head: 'Messages', figure: true, cell: (r) => count(r.smsCount) },
            { head: 'Talk time', figure: true, cell: (r) => (r.totalDurationS > 0 ? lengthOfTime(r.totalDurationS) : 'None') },
            { head: 'At night', figure: true, cell: (r) => `${count(Math.round(r.nightCallRatio * r.callCount))} of ${count(r.callCount)}` },
            { head: 'First', cell: (r) => istTime(r.firstCall) },
            { head: 'Last', cell: (r) => istTime(r.lastCall) },
            { head: 'Records', cell: (r) => <CallsButton choose={choose} filter={{ of: number, other: r.counterparty }} /> },
          ]} />
        )}
      </Answer>
    </>
  );
}

export function Hours({ caseId, number, get }: AskProps) {
  const asked = useAnalysis<HourCell>(caseId, 'activity-heatmap', { target: number, ...daysOf(get) });
  return (
    <>
      <Meaning>When this number made calls and sent messages, by weekday and hour in Indian time. What it received is not counted, since that says nothing about its own habits.</Meaning>
      <Answer asked={asked} empty="This number made no call and sent no message on these days.">{(rows) => <HourGrid cells={rows} />}</Answer>
    </>
  );
}

function End({ end, onOpenFile }: { end: DayEnd; onOpenFile: (id: string) => void }) {
  return (
    <div className="min-w-44">
      <span className="font-medium tabular-nums">{istClock(end.at)}</span> {end.made ? 'to' : 'from'} <span className="font-mono text-[13px]">{end.other ?? 'a protected number'}</span>
      <span className="block text-xs text-muted-foreground">{end.seconds === null ? 'Length not recorded' : lengthOfTime(end.seconds)}</span>
      <SourceLink source={end.source} onOpen={onOpenFile} />
    </div>
  );
}

export function Days({ caseId, number, get, choose, onOpenFile }: AskProps) {
  const asked = useAnalysis<DayRow>(caseId, 'daily-calls', { target: number, ...daysOf(get) });
  return (
    <>
      <Meaning>The first and the last call of each day in India, made or received. Messages and data sessions are left out, since machines send many of them. It does not say when somebody woke up or slept.</Meaning>
      <Answer asked={asked} empty="No call of this number on these days.">
        {(rows) => (
          <LongTable label="First and last call of each day" rows={rows} keyOf={(r) => r.day} columns={[
            { head: 'Day', cell: (r) => <span className="whitespace-nowrap">{istDay(dayStart(r.day))}</span> },
            { head: 'Calls', figure: true, cell: (r) => count(r.calls) },
            { head: 'First call', cell: (r) => <End end={r.first} onOpenFile={onOpenFile} /> },
            { head: 'Last call', cell: (r) => (r.calls === 1 ? 'The same call' : <End end={r.last} onOpenFile={onOpenFile} />) },
            { head: 'Records', cell: (r) => <CallsButton choose={choose} filter={{ of: number, ...wholeDay(r.day), sort: 'oldest' }}>Show the day</CallsButton> },
          ]} />
        )}
      </Answer>
    </>
  );
}

interface Stay { key: string; cellId: string | null; lac: string | null; place: string | null; from: string; to: string; records: number; source: PlaceRow['source'] }

/** Records that follow each other at one tower are one line, or the way would be hidden among them. */
export function staysOf(rows: PlaceRow[]): Stay[] {
  const stays: Stay[] = [];
  for (const row of rows) {
    const last = stays.at(-1);
    if (last && last.cellId === row.cellId && last.lac === row.lac) {
      last.to = row.startTime;
      last.records++;
      continue;
    }
    const place = row.address ?? (row.lat !== null && row.lng !== null ? `${row.lat.toFixed(4)}, ${row.lng.toFixed(4)}` : null);
    stays.push({ key: `${row.startTime}-${stays.length}`, cellId: row.cellId, lac: row.lac, place, from: row.startTime, to: row.startTime, records: 1, source: row.source });
  }
  return stays;
}

export function Places({ caseId, number, get, choose, onOpenFile }: AskProps) {
  const asked = useAnalysis<PlaceRow>(caseId, 'location-trail', { target: number, ...daysOf(get) });
  return (
    <>
      <Meaning>
        The towers this phone used, in order. A tower serves an area that can be several kilometres wide: it does not show the spot, nor that the phone stayed there between two records.
      </Meaning>
      <Answer asked={asked} empty="No record with a tower for this number on these days.">
        {(rows) => {
          const stays = staysOf(rows);
          const unknown = new Set(stays.filter((s) => s.cellId && !s.place).map((s) => `${s.cellId}:${s.lac}`)).size;
          return (
            <div className="space-y-2">
              {unknown > 0 && (
                <p className="text-sm">
                  {some(unknown, 'tower')} on this way {unknown === 1 ? 'has' : 'have'} no address yet.{' '}
                  <Button variant="link" size="xs" className="h-auto px-0" onClick={() => choose({ tab: 'towers' })}>Add the operator&apos;s tower list</Button>
                </p>
              )}
              <LongTable label="Way of the phone" rows={stays} keyOf={(s) => s.key} columns={[
                { head: 'From', cell: (s) => <span className="whitespace-nowrap">{istTime(s.from)}</span> },
                { head: 'Last record there', cell: (s) => <span className="whitespace-nowrap">{s.records === 1 ? 'One record only' : istTime(s.to)}</span> },
                { head: 'Tower', cell: (s) => <span className="break-all">{towerName(s)}</span> },
                { head: 'Place', cell: (s) => s.place ?? (s.cellId ? 'Not in the tower list' : '') },
                { head: 'First record', cell: (s) => <SourceLink source={s.source} onOpen={onOpenFile} /> },
                { head: 'Records', cell: (s) => <CallsButton choose={choose} filter={{ of: number, ...around(s.from, s.to), sort: 'oldest' }}>{`Show ${some(s.records, 'record')}`}</CallsButton> },
              ]} />
            </div>
          );
        }}
      </Answer>
    </>
  );
}

/** A number the officer may change. It goes into the address when the field is left or Enter is pressed. */
function Amount({ label, name, value, min, max, choose }: { label: string; name: string; value: number; min: number; max: number; choose: Choose }) {
  const take = (typed: string) => {
    const n = Math.round(Number(typed));
    if (typed && n >= min && n <= max) choose({ [name]: String(n) });
  };
  return (
    <label className="flex items-center gap-2">
      {label}
      <Input key={value} type="number" min={min} max={max} defaultValue={value} className="w-20" onBlur={(event) => take(event.target.value)}
        onKeyDown={(event) => { if (event.key === 'Enter') take(event.currentTarget.value); }} />
    </label>
  );
}
const within = (typed: string, usual: number) => (/^\d{1,4}$/.test(typed) ? Number(typed) : usual);

export function Bursts({ caseId, number, get, choose }: AskProps) {
  const [least, minutes] = [Math.max(2, within(get('least'), 10)), Math.max(1, within(get('minutes'), 60))];
  const asked = useAnalysis<BurstRow>(caseId, 'burst-detection', { target: number, threshold: least, windowMinutes: minutes, ...daysOf(get) });
  return (
    <>
      <Meaning>Times when this number made many calls or sent many messages one after another. A shop, a taxi or a phone that sends messages by itself does the same: look at whom it called.</Meaning>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
        <Amount label="At least this many records" name="least" value={least} min={2} max={1000} choose={choose} />
        <Amount label="within minutes" name="minutes" value={minutes} min={1} max={1440} choose={choose} />
      </div>
      <Answer asked={asked} empty={`Never ${count(least)} or more within ${count(minutes)} minutes on these days.`}>
        {(rows) => (
          <LongTable label="Many calls in a short time" rows={rows} keyOf={(r) => r.windowStart} columns={[
            { head: 'From', cell: (r) => istTime(r.windowStart) },
            { head: 'To', cell: (r) => istTime(r.windowEnd) },
            { head: 'Calls and messages', figure: true, cell: (r) => count(r.callCount) },
            { head: 'Records', cell: (r) => <CallsButton choose={choose} filter={{ of: number, way: 'made', ...around(r.windowStart, r.windowEnd), sort: 'oldest' }} /> },
          ]} />
        )}
      </Answer>
    </>
  );
}

const OVERLAP = { true: 'Yes', false: 'No', null: 'A length is not recorded' };

export function Conferences({ caseId, number, get, choose, onOpenFile }: AskProps) {
  const seconds = Math.max(1, within(get('gap'), 60));
  const asked = useAnalysis<ConferenceRow>(caseId, 'conference-calls', { target: number, overlapSeconds: seconds, ...daysOf(get) });
  return (
    <>
      <Meaning>Two calls from this number to two different numbers that began close together. The records do not say that three people spoke with each other. If the second call began while the first was running, that is possible.</Meaning>
      <div className="text-sm"><Amount label="Begun within seconds of each other" name="gap" value={seconds} min={1} max={3600} choose={choose} /></div>
      <Answer asked={asked} empty={`No two calls to different numbers began within ${count(seconds)} seconds of each other on these days.`}>
        {(rows) => (
          <LongTable label="Conference calls" rows={rows} keyOf={(r, index) => `${r.anchorTime}-${index}`} columns={[
            { head: 'Day', cell: (r) => <span className="whitespace-nowrap">{istDay(r.anchorTime)}</span> },
            ...([0, 1] as const).map((i) => ({
              head: i === 0 ? 'First call to' : 'Second call to',
              cell: (r: ConferenceRow) => (
                <div className="min-w-40">
                  <NumberButton number={r.calls[i]!.number} choose={choose} />
                  <span className="block text-xs text-muted-foreground">{new Date(r.calls[i]!.at).getUTCSeconds() ? `${istClock(r.calls[i]!.at)}:${String(new Date(r.calls[i]!.at).getUTCSeconds()).padStart(2, '0')}` : istClock(r.calls[i]!.at)}, {length(r.calls[i]!.seconds)}</span>
                  <SourceLink source={r.calls[i]!.source} onOpen={onOpenFile} />
                </div>
              ),
            })),
            { head: 'Second began while the first was running', cell: (r) => OVERLAP[`${r.overlaps}`] },
          ]} />
        )}
      </Answer>
    </>
  );
}

export function Circles({ caseId, number, get, choose }: AskProps) {
  const asked = useAnalysis<CircleRow, { roaming: Page<CircleRow> }>(caseId, 'roaming-periods', { target: number, ...daysOf(get) }, (data) => data.roaming);
  return (
    <>
      <Meaning>The roaming circles the operator wrote down for this phone, each with its first and last record. Between the two the phone may have been elsewhere. Near a border the neighbouring circle can appear although nobody travelled.</Meaning>
      <Answer asked={asked} empty="The operator noted no roaming for this number on these days.">
        {(rows) => (
          <LongTable label="Roaming" rows={rows} keyOf={(r) => r.circle} columns={[
            { head: 'Circle', cell: (r) => r.circle },
            { head: 'First record', cell: (r) => istTime(r.startTime) },
            { head: 'Last record', cell: (r) => istTime(r.endTime) },
            { head: 'Calls', figure: true, cell: (r) => count(r.callCount) },
            { head: 'Messages', figure: true, cell: (r) => count(r.smsCount) },
            { head: 'Records', cell: (r) => <CallsButton choose={choose} filter={{ of: number, circle: r.circle, sort: 'oldest' }} /> },
          ]} />
        )}
      </Answer>
    </>
  );
}

export function Handsets({ caseId, number }: AskProps) {
  const asked = useAnalysis<SwapRow>(caseId, 'imei-imsi', { target: number });
  return (
    <>
      <Meaning>Changes of the handset (IMEI) or of the SIM (IMSI) in the records of this number, over all days. A repaired phone or a faulty export can look like a change too.</Meaning>
      <Answer asked={asked} empty="No change of handset or SIM in the records.">
        {(rows) => (
          <LongTable label="Handset and SIM" rows={rows} keyOf={(r, index) => `${r.swapType}-${index}`} columns={[
            { head: 'Change', cell: (r) => (r.swapType === 'SIM_SWAP' ? 'SIM changed' : 'Handset changed') },
            { head: 'IMEI', cell: (r) => <span className="font-mono text-[13px]">{r.imei ?? 'Not recorded'}</span> },
            { head: 'IMSI', cell: (r) => <span className="font-mono text-[13px]">{r.imsi ?? 'Not recorded'}</span> },
            { head: 'First seen', cell: (r) => istTime(r.firstSeen) },
            { head: 'Last seen', cell: (r) => istTime(r.lastSeen) },
          ]} />
        )}
      </Answer>
    </>
  );
}
