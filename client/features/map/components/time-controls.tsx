'use client';

import { useState } from 'react';
import { Pause, Play } from 'lucide-react';
import { DayField } from '@/components/records/day-field';
import { Button } from '@/components/ui/button';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { Slider } from '@/components/ui/slider';
import { humanise } from '@/features/cases/lib/format';
import { istDay, istDayKey, istTime } from '@/lib/ist';
import type { usePlayback } from '../hooks/use-playback';
import type { Period } from '../lib/period';

const SPEEDS = [1, 2, 5, 10];

/** Which days and which offence the map shows, and a slider that lets the incidents appear in their order. */
export function TimeControls({ period, chosen, onDays, playback, offence, offences, onOffence }: {
  period: Period;
  /** Days were chosen; without a choice the map shows every located case. */
  chosen: boolean;
  onDays: (days: { from: string | null; to: string | null }) => void;
  playback: ReturnType<typeof usePlayback>;
  /** '' means every offence. */
  offence: string;
  offences: string[];
  onOffence: (offence: string) => void;
}) {
  const [problem, setProblem] = useState('');
  const { moment, playing, speed } = playback;
  const pick = (days: { from: string; to: string }) => {
    if (days.from > days.to) return setProblem('The last day is before the first.');
    setProblem('');
    onDays(days);
  };
  const [from, to] = [istDayKey(period.from), istDayKey(period.to)];
  const length = period.to - period.from;

  return (
    <div className="space-y-3 rounded-xl border bg-card px-4 py-3 text-sm">
      <div className="flex flex-wrap items-end gap-3">
        <DayField label="From" value={from} onChange={(day) => pick({ from: day || from, to })} />
        <DayField label="To" value={to} onChange={(day) => pick({ from, to: day || to })} />
        <label className="grid gap-1">
          <span className="text-muted-foreground">Offence</span>
          <NativeSelect value={offence} onChange={(event) => onOffence(event.target.value)}>
            <NativeSelectOption value="">All offences</NativeSelectOption>
            {offences.map((type) => <NativeSelectOption key={type} value={type}>{humanise(type)}</NativeSelectOption>)}
          </NativeSelect>
        </label>
        {chosen && <Button variant="outline" onClick={() => { setProblem(''); onDays({ from: null, to: null }); }}>Show all days</Button>}
        {problem && <p role="alert" className="text-destructive">{problem}</p>}
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-xs text-muted-foreground tabular-nums">
        <Button size="icon-sm" aria-label={playing ? 'Pause' : 'Play'} onClick={playback.toggle}>{playing ? <Pause /> : <Play />}</Button>
        <div role="group" aria-label="Speed" className="flex gap-1">
          {SPEEDS.map((times) => (
            <Button key={times} size="xs" variant={speed === times ? 'secondary' : 'ghost'} aria-pressed={speed === times} onClick={() => playback.setSpeed(times)}>{times}×</Button>
          ))}
        </div>
        <span className="whitespace-nowrap">Until {istTime(moment)}</span>
        <div className="order-last min-w-0 basis-full sm:order-none sm:flex-1 sm:basis-0">
          <Slider min={0} max={100} step={0.1} value={[((moment - period.from) / length) * 100]} aria-label="Time scrubber"
            onValueChange={(value) => {
              const at = typeof value === 'number' ? value : (value[0] ?? 0);
              playback.moveTo(at >= 100 ? null : period.from + (at / 100) * length);
            }} />
        </div>
        <span className="whitespace-nowrap">{istDay(period.to)}</span>
      </div>
    </div>
  );
}
