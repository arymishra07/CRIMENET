'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { useCan } from '@/lib/hooks/use-can';
import { useCorrectClock, type Media } from '../../api/media';
import { indianTime, place } from './media-words';

type Report = NonNullable<Media['reading']>['report'];
type Track = Report['tracks'][number];

const KINDS = { video: 'Picture track', audio: 'Sound track', cover: 'Cover picture', other: 'Other track' };
const PROBLEMS = {
  PARTLY_UNREADABLE: 'Part of this recording could not be read, so what is listed here may be incomplete.',
  MORE_PICTURE_TRACKS: 'It has more than one picture track. Only the first is shown and compared.',
  NO_OWN_TIMES: 'The file states no times. They are counted from the number of pictures, so they are only as good as the rate that is assumed.',
  TIMES_JUMP_BACK: 'The times in the file jump back at some place, as when two recordings are joined or a camera is set to another time.',
};
const METHODS: Record<string, string> = {
  EVERY_SECOND: 'one frame for each second, or fewer in a long video',
  KEY_FRAMES: 'key frames only, so a scene between them can be missed',
};

/** What this screen does not say. It stands beside every recording. */
export function MediaLimits() {
  return (
    <p className="rounded-md border p-3 text-sm">
      This shows what stands in the file. It does not say whether the recording is genuine or altered. Signed origin details
      (Content Credentials, C2PA) are not checked here. Many genuine recordings have none, and sending a file through a messaging app
      often removes them and compresses it again, so neither proves anything. Nobody is recognised by face or voice in a recording.
    </p>
  );
}

function trackWords(track: Track): string {
  return [
    track.codec ?? 'kind not known',
    track.width && track.height && `${track.width} x ${track.height}`,
    track.rotation && `turned ${track.rotation} degrees when shown`,
    track.frames !== undefined && `${track.frames} frames`,
    track.variableRate && 'frames at uneven intervals, so go by the time and not by a frame count',
    track.sampleRate && `${track.sampleRate} samples a second`,
    track.channels && `${track.channels} ${track.channels === 1 ? 'channel' : 'channels'}`,
    `time unit ${track.timeBase} s`,
  ].filter(Boolean).join(', ');
}

/** The same value often stands in the file and again in every track. */
function clocksOf(report: Report) {
  const clocks = new Map<string, Report['clocks'][number] & { places: string[] }>();
  for (const clock of report.clocks) {
    const key = JSON.stringify([clock.field, clock.value, clock.zone]);
    const same = clocks.get(key);
    if (same) same.places.push(clock.place);
    else clocks.set(key, { ...clock, places: [clock.place] });
  }
  return [...clocks.values()];
}

export function MediaFacts({ media }: { media: Media }) {
  if (!media.reading) {
    return <p className="text-sm">Nothing has been read from this recording. The steps below say whether it failed or has not run yet.</p>;
  }
  const { report } = media.reading;
  const { overview } = media;
  return (
    <div className="space-y-2 text-sm">
      {report.problems.map((problem) => <p key={problem} className="text-attention">{PROBLEMS[problem]}</p>)}
      <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1">
        <dt className="text-muted-foreground">Length</dt>
        <dd>{report.duration === null ? 'Not stated in the file' : place(Number(report.duration))}</dd>
        {report.tracks.map((track) => (
          <div key={track.index} className="contents">
            <dt className="text-muted-foreground">{KINDS[track.kind]}</dt>
            <dd>{trackWords(track)}</dd>
          </div>
        ))}
        {report.audio === 'ABSENT' && (
          <>
            <dt className="text-muted-foreground">Sound</dt>
            <dd>This file has no sound track. That does not say why.</dd>
          </>
        )}
      </dl>
      {report.tracks.some(({ kind }) => kind === 'video') && (overview ? (
        <p className="text-muted-foreground">
          {overview.comparedFrames} frames are kept for comparing with pictures: {METHODS[overview.method] ?? overview.method}.
          {overview.partly && ' Some frames could not be read.'}
        </p>
      ) : (
        <p className="text-attention">No overview was made of this video, so it cannot be compared with pictures.</p>
      ))}
    </div>
  );
}

export function MediaClocks({ fileId, media }: { fileId: string; media: Media }) {
  const allowed = useCan('evidence', 'upload');
  const [writing, setWriting] = useState(false);
  const clocks = media.reading ? clocksOf(media.reading.report) : [];
  return (
    <div className="space-y-3 text-sm">
      {media.reading && clocks.length === 0 && <p>The file holds no date or time.</p>}
      {clocks.length > 0 && (
        <ul className="space-y-1">
          {clocks.map((clock) => (
            <li key={`${clock.field} ${clock.value} ${clock.zone}`}>
              In the file ({clock.field}, {clock.places.join(', ')}): <span className="font-mono">{clock.value}</span>,{' '}
              {clock.zone ? `zone written as ${clock.zone}` : 'time zone not known'}. Not checked.
            </li>
          ))}
        </ul>
      )}
      {media.corrections.map((correction, index) => (
        <div key={correction.id} className="rounded-md border p-3">
          <p>{index === 0 ? 'Latest correction' : 'Earlier correction'}: the recording starts at {indianTime(correction.startsAt)}.</p>
          <p>Rests on: {correction.source}</p>
          <p>Reason: {correction.reason}</p>
          <p className="text-xs text-muted-foreground">By {correction.by.name ?? `account ${correction.by.id}`}, {indianTime(correction.at)}</p>
        </div>
      ))}
      {allowed && (writing
        ? <CorrectionForm fileId={fileId} onDone={() => setWriting(false)} />
        : <Button size="sm" variant="outline" onClick={() => setWriting(true)}>Correct the clock</Button>)}
    </div>
  );
}

function CorrectionForm({ fileId, onDone }: { fileId: string; onDone: () => void }) {
  const correct = useCorrectClock(fileId);
  const [start, setStart] = useState('');
  const [source, setSource] = useState('');
  const [reason, setReason] = useState('');
  return (
    <form
      className="space-y-2"
      onSubmit={(event) => {
        event.preventDefault();
        // Typed as Indian time and sent with that offset, so the record shows what was written.
        const startsAt = `${start}${start.length === 16 ? ':00' : ''}+05:30`;
        correct.mutate({ startsAt, source: source.trim(), reason: reason.trim() }, { onSuccess: onDone });
      }}
    >
      <p className="text-muted-foreground">This is added beside the time in the file. It does not replace it.</p>
      <label className="block space-y-1">
        <span className="font-medium">Real time at 0:00 of the recording (Indian time)</span>
        <Input type="datetime-local" step={1} value={start} onChange={(event) => setStart(event.target.value)} />
      </label>
      <label className="block space-y-1">
        <span className="font-medium">What does this rest on?</span>
        <Input value={source} maxLength={1000} placeholder="Seizure memo, or the clock it was compared with" onChange={(event) => setSource(event.target.value)} />
      </label>
      <label className="block space-y-1">
        <span className="font-medium">Why is the clock in the file wrong or not enough?</span>
        <Textarea value={reason} maxLength={1000} onChange={(event) => setReason(event.target.value)} />
      </label>
      {correct.error && <p role="alert" className="text-destructive">{correct.error.message}</p>}
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={correct.isPending || !start || source.trim().length < 5 || reason.trim().length < 5}>
          {correct.isPending ? 'Saving...' : 'Save correction'}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onDone}>Cancel</Button>
      </div>
    </form>
  );
}
