'use client';

import { useImperativeHandle, useRef, useState, type Ref } from 'react';
import { Button } from '@/components/ui/button';
import { useSession } from '@/features/auth/lib/auth-client';
import type { Media } from '../../api/media';
import { indianTime, place } from './media-words';

export interface MediaPlayerHandle {
  playFrom: (seconds: number) => void;
}

const MADE = {
  PICTURES_AS_RECEIVED: 'The pictures are the ones that were received. They were only put into a file that a browser can play.',
  REDUCED: 'This copy is smaller than the original, so that a browser can play it. Look at details in the exact frames below, which come from the original.',
  SOUND: 'The sound was stored again so that a browser can play it.',
};

/** Plays the copy that the server made. What an officer relies on is the original: its exact frames open below. */
export function MediaPlayer({ fileId, title, sound, media, onShowFrame, ref }: {
  fileId: string; title: string; sound: boolean; media: Media; onShowFrame?: (seconds: number) => void; ref?: Ref<MediaPlayerHandle>;
}) {
  const { playing, corrections } = media;
  const viewer = useSession().data?.user?.name;
  const box = useRef<HTMLDivElement>(null);
  const player = useRef<HTMLMediaElement>(null);
  const [at, setAt] = useState(0);
  const [failed, setFailed] = useState(false);

  useImperativeHandle(ref, () => ({
    playFrom: (seconds) => {
      if (!player.current) return;
      box.current?.scrollIntoView({ block: 'nearest' });
      player.current.currentTime = seconds;
      // A browser may refuse to start by itself. The place is set all the same.
      void player.current.play()?.catch(() => {});
    },
  }));

  if (playing.state === 'SWITCHED_OFF') return <p className="text-sm text-muted-foreground">Playing is switched off on this server. Open the recording by its moments.</p>;
  if (playing.state === 'FAILED') return <p className="text-sm text-attention">This recording cannot be played here: {playing.reason ?? 'no copy that plays could be made.'}</p>;
  if (playing.state === 'NOT_MADE') {
    return (
      <p className="text-sm text-muted-foreground">
        There is no copy that plays yet. It is made at the end of reading, and a long video takes some minutes. If the reading is finished, read the file again.
      </p>
    );
  }

  const start = corrections[0]?.startsAt;
  const shared = {
    ref: (element: HTMLMediaElement | null) => { player.current = element; },
    src: `/api/evidence/${encodeURIComponent(fileId)}/media/playing-copy`,
    controls: true,
    preload: 'metadata' as const,
    'aria-label': `${sound ? 'Sound' : 'Video'} of ${title}`,
    onTimeUpdate: () => setAt(player.current?.currentTime ?? 0),
    onSeeked: () => setAt(player.current?.currentTime ?? 0),
    onError: () => setFailed(true),
    onContextMenu: (event: React.MouseEvent) => event.preventDefault(),
  };
  return (
    <div ref={box} className="space-y-2">
      {sound ? (
        <audio {...shared} controlsList="nodownload" className="w-full" />
      ) : (
        <div className="relative overflow-hidden rounded-md border bg-black">
          {/* The browser's own full screen would leave the name out. */}
          <video {...shared} controlsList="nodownload nofullscreen noremoteplayback" disablePictureInPicture playsInline className="mx-auto max-h-[70dvh] w-full" />
          {viewer && (
            <div aria-hidden className="pointer-events-none absolute inset-0 grid grid-cols-2 place-items-center overflow-hidden text-sm text-white/25 select-none">
              {[0, 1, 2, 3].map((n) => <span key={n} className="-rotate-12 whitespace-nowrap">{viewer}</span>)}
            </div>
          )}
        </div>
      )}
      {failed && (
        <p role="alert" className="flex flex-wrap items-center gap-2 text-sm text-destructive">
          The recording could not be played. You may have been signed out, or the copy could not be loaded.
          <Button size="sm" variant="outline" onClick={() => { setFailed(false); player.current?.load(); }}>Try again</Button>
        </p>
      )}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm tabular-nums">
        <span>
          At {place(Math.floor(at * 10) / 10)}
          {start && ` (${indianTime(Date.parse(start) + at * 1000)}, by the latest clock correction)`}
        </span>
        {!sound && onShowFrame && <Button size="sm" variant="outline" onClick={() => { player.current?.pause(); onShowFrame(player.current?.currentTime ?? at); }}>Exact frame of the original</Button>}
      </div>
      <p className="text-xs text-muted-foreground">
        {playing.how && MADE[playing.how]} It is not the evidence itself. Playing is recorded with your name.
      </p>
    </div>
  );
}
