'use client';

import { useRef } from 'react';
import { useMedia } from '../../api/media';
import { FrameLinks } from './frame-links';
import { MediaClocks, MediaFacts, MediaLimits } from './media-facts';
import { MediaPlayer, type MediaPlayerHandle } from './media-player';
import { MediaView, type MediaViewHandle } from './media-view';
import { Section } from './section';

/** A recording in the file panel: played, its pictures by time, what the file says, its clocks and its links to pictures. */
export function MediaPanel({ fileId, title, type, locked }: { fileId: string; title: string; type: string; locked: boolean }) {
  const media = useMedia(fileId);
  const viewer = useRef<MediaViewHandle>(null);
  const player = useRef<MediaPlayerHandle>(null);
  // A sound recorder may write an MP4 as well, so the tracks decide once they are read.
  const tracks = media.data?.reading?.report.tracks;
  const sound = tracks ? !tracks.some(({ kind }) => kind === 'video') : type.startsWith('audio/');
  return (
    <>
      {!locked && media.data?.reading && (
        <MediaPlayer ref={player} fileId={fileId} title={title} sound={sound} media={media.data} onShowFrame={(at) => viewer.current?.open({ at })} />
      )}
      {!locked && <MediaView ref={viewer} fileId={fileId} title={title} sound={sound} media={media.data} />}
      <MediaLimits />
      {media.isPending && <p role="status" className="text-sm">Loading what was read...</p>}
      {media.error && <p role="alert" className="text-sm text-destructive">{media.error.message}</p>}
      {media.data && (
        <>
          <Section title="Tracks"><MediaFacts media={media.data} /></Section>
          <Section title="Date and time"><MediaClocks fileId={fileId} media={media.data} /></Section>
        </>
      )}
      {!sound && !locked && (
        <Section title="Pictures that look like this video"><FrameLinks fileId={fileId} isPicture={false} onShow={(moment) => viewer.current?.open(moment)} /></Section>
      )}
    </>
  );
}
