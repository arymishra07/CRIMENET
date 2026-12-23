'use client';

import { useState } from 'react';
import { Answer, Meaning } from '@/components/records/answer';
import { LongTable } from '@/components/records/long-table';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { hasNoWarrant, NOT_CHECKED, warrantNotChecked } from '@/lib/api/warrant';
import { count, fromIstField, istField, istTime, some } from '@/lib/ist';
import { useAnalysis, useCells, type AtTowerRow, type CellRow } from '../api/use-cdr';
import { towerKey, towerName, type Choose } from '../lib/choices';
import { CallsButton, NumberButton } from './number-answers';

const MOST = 10;

/** One place and one time: which phones were at these towers? The server asks for a warrant first. */
export function TowerQuestion({ caseId, choose }: { caseId: string; choose: Choose }) {
  const cells = useCells(caseId);
  const [towers, setTowers] = useState<string[]>([]);
  const [words, setWords] = useState('');
  const [times, setTimes] = useState({ from: '', to: '' });
  const [asking, setAsking] = useState<{ towers: string[]; window: { start: string; end: string } } | null>(null);
  const asked = useAnalysis<AtTowerRow>(caseId, 'tower-dump', asking);

  const text = words.trim().toLowerCase();
  const [start, end] = [fromIstField(times.from), fromIstField(times.to)];
  const backwards = start !== null && end !== null && start >= end;
  const missing = towers.length === 0 ? 'Choose at least one tower.' : !start || !end ? 'Give the time from and to.' : backwards ? 'The end is before the start.' : '';

  const pick = (cell: CellRow, on: boolean) => {
    const key = towerKey(cell);
    setTowers((old) => (on ? [...old, key] : old.filter((k) => k !== key)));
    // A first idea of the time: what the records of this tower cover.
    if (on && !times.from && !times.to) setTimes({ from: istField(cell.firstSeen), to: istField(new Date(Date.parse(cell.lastSeen) + 60_000)) });
  };

  return (
    <div className="space-y-4">
      <Meaning>
        Which phones have a record at these towers in this time. A tower serves an area that can be several kilometres wide, and most people there have nothing to do with the case.
        This question needs a warrant for a tower dump on this case, and it is written in the audit log.
      </Meaning>
      <Answer asked={cells} empty="The call records of this case name no tower.">
        {(rows) => {
          const found = rows.filter((cell) => !text || `${towerName(cell)} ${cell.address ?? ''}`.toLowerCase().includes(text));
          return (
            <form className="space-y-4" onSubmit={(event) => {
              event.preventDefault();
              if (!missing) setAsking({ towers, window: { start: start!.toISOString(), end: end!.toISOString() } });
            }}>
              <fieldset className="space-y-2">
                <legend className="text-sm font-semibold">1. The place: up to {MOST} towers</legend>
                <Input type="search" aria-label="Find a tower" placeholder="Find a tower or an address" value={words} onChange={(event) => setWords(event.target.value)} className="max-w-xs" />
                {found.length === 0 && <p className="text-sm text-muted-foreground">No tower or address in this case contains &quot;{words.trim()}&quot;.</p>}
                <div className="max-h-72 overflow-y-auto">
                  {found.length > 0 && (
                    <LongTable key={text} label="Towers in this case" rows={found} keyOf={towerKey} chosen={(cell) => towers.includes(towerKey(cell))} columns={[
                      { head: 'Tower', cell: (cell) => {
                        const on = towers.includes(towerKey(cell));
                        return (
                          <label className="flex items-start gap-2">
                            <input type="checkbox" className="mt-0.5" checked={on} disabled={!on && towers.length >= MOST} onChange={(event) => pick(cell, event.target.checked)} />
                            <span className="break-all">{towerName(cell)}</span>
                          </label>
                        );
                      } },
                      { head: 'Place', cell: (cell) => cell.address ?? 'Not in the tower list' },
                      { head: 'Records', figure: true, cell: (cell) => count(cell.records) },
                      { head: 'From', cell: (cell) => istTime(cell.firstSeen) },
                      { head: 'To', cell: (cell) => istTime(cell.lastSeen) },
                    ]} />
                  )}
                </div>
              </fieldset>
              <fieldset className="flex flex-wrap items-end gap-3">
                <legend className="mb-1 text-sm font-semibold">2. The time, Indian time</legend>
                <label className="grid gap-1 text-sm"><span className="text-muted-foreground">From</span>
                  <Input type="datetime-local" value={times.from} onChange={(event) => setTimes({ ...times, from: event.target.value })} /></label>
                <label className="grid gap-1 text-sm"><span className="text-muted-foreground">To</span>
                  <Input type="datetime-local" value={times.to} onChange={(event) => setTimes({ ...times, to: event.target.value })} /></label>
                <Button type="submit" disabled={missing !== ''}>Who was there?</Button>
                {missing && <p className="text-sm text-muted-foreground">{missing}</p>}
              </fieldset>
            </form>
          );
        }}
      </Answer>

      {asking && (
        <section aria-label="Phones at these towers" className="space-y-2">
          <h3 className="text-sm font-semibold">
            {some(asking.towers.length, 'tower')}, {istTime(asking.window.start)} to {istTime(asking.window.end)}
          </h3>
          {hasNoWarrant(asked.error) ? (
            <div role="alert" className="space-y-1 rounded-lg border border-dashed border-attention p-4 text-sm">
              <p className="font-medium">No active warrant for a tower dump is recorded in your name on this case.</p>
              <p>The question was not answered. The warrant has to be entered and approved first; ask the station head or the supervisor of this case. What one number did can be seen without it, under A number.</p>
            </div>
          ) : (
            <Answer asked={warrantNotChecked(asked.error) ? { ...asked, error: new Error(NOT_CHECKED) } : asked} empty="No phone has a record at these towers in this time.">
              {(rows) => (
                <LongTable label="Phones at these towers" rows={rows} keyOf={(r) => r.number} columns={[
                  { head: 'Number', cell: (r) => <NumberButton number={r.number} choose={choose} /> },
                  { head: 'Times seen', figure: true, cell: (r) => count(r.presenceCount) },
                  { head: 'Towers', cell: (r) => <span className="break-all">{r.towerIds.join(', ')}</span> },
                  { head: 'First', cell: (r) => istTime(r.firstSeen) },
                  { head: 'Last', cell: (r) => istTime(r.lastSeen) },
                  { head: 'Records', cell: (r) => (
                    <CallsButton choose={choose} filter={{ of: r.number, from: istField(asking.window.start), to: istField(asking.window.end), sort: 'oldest' }} />
                  ) },
                ]} />
              )}
            </Answer>
          )}
        </section>
      )}
    </div>
  );
}
