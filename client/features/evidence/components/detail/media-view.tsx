'use client';

import { useEffect, useImperativeHandle, useMemo, useRef, useState, type Ref } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useMoment, type Media, type Moment } from '../../api/media';
import { indianTime, place, secondsFrom } from './media-words';

export interface MediaViewHandle {
  open: (moment: Moment) => void;
}

/**
 * One moment of a recording as a picture that carries the viewer's name. It is made from the original.
 * `media` is left out for a file opened under a grant, which shows pictures only.
 */
export function MediaView({ fileId, title, sound, media, ref }: { fileId: string; title: string; sound: boolean; media?: Media; ref?: Ref<MediaViewHandle> }) {
  const view = useMoment(fileId);
  // The last moment shown stays up when the next one is refused.
  const [shown, setShown] = useState<{ moment: Moment; answer: NonNullable<typeof view.data> } | null>(null);
  const [typed, setTyped] = useState('');
  const [wrong, setWrong] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const url = useMemo(() => (shown ? URL.createObjectURL(shown.answer.image) : null), [shown]);
  useEffect(() => () => void (url && URL.revokeObjectURL(url)), [url]);

  const open = (moment: Moment) => view.mutate(moment, { onSuccess: (answer) => setShown({ moment, answer }) });
  useImperativeHandle(ref, () => ({
    open: (moment) => {
      box.current?.scrollIntoView({ block: 'nearest' });
      open(moment);
    },
  }));

  const seconds = shown && (shown.answer.seconds ?? shown.moment.at ?? null);
  const start = media?.corrections[0]?.startsAt;
  const caption = !shown ? '' : seconds === null ? 'Overview' : `${sound ? 'Sound around' : 'Frame at'} ${place(seconds)}`;
  const moments = media?.overview?.moments ?? [];

  return (
    <div ref={box} className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" disabled={view.isPending} onClick={() => open({})}>{view.isPending ? 'Opening...' : 'View overview'}</Button>
        <form
          className="flex items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            const at = secondsFrom(typed);
            setWrong(at === null);
            if (at !== null) open({ at });
          }}
        >
          <Input aria-label="Time in the recording" placeholder="1:23.5" className="h-8 w-28" value={typed} onChange={(event) => setTyped(event.target.value)} />
          <Button type="submit" size="sm" variant="outline" disabled={view.isPending}>Go to time</Button>
        </form>
        {shown && !sound && seconds !== null && (
          <>
            <Button size="sm" variant="outline" disabled={view.isPending || !shown.answer.previous} onClick={() => open({ pts: shown.answer.previous! })}>Previous frame</Button>
            <Button size="sm" variant="outline" disabled={view.isPending || !shown.answer.next} onClick={() => open({ pts: shown.answer.next! })}>Next frame</Button>
          </>
        )}
      </div>
      {wrong && <p role="alert" className="text-sm text-destructive">Write the time as minutes and seconds, such as 1:23.5.</p>}
      {view.error && <p role="alert" className="text-sm text-destructive">{view.error.message}</p>}
      {url && (
        <figure className="space-y-1">
          {/* eslint-disable-next-line @next/next/no-img-element -- a blob made in the browser */}
          <img src={url} alt={`${caption} of ${title}`} className="w-full rounded-md border bg-white" />
          <figcaption className="text-sm">
            {caption}
            {seconds !== null && start && ` (${indianTime(Date.parse(start) + seconds * 1000)}, by the latest clock correction)`}
          </figcaption>
        </figure>
      )}
      {!sound && moments.length > 0 && (
        <div role="group" aria-label="Moments in the overview" className="flex flex-wrap gap-1">
          {moments.map((moment) => (
            <Button key={moment.pts} size="xs" variant="ghost" disabled={view.isPending} onClick={() => open({ pts: moment.pts })}>{place(moment.seconds)}</Button>
          ))}
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        Pictures are made from the recording; the original is not changed. {sound && 'Here the sound is drawn: a high wave is a loud place. '}
        Every view is recorded and the picture carries your name.
      </p>
    </div>
  );
}
