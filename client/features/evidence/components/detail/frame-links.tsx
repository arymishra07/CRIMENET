'use client';

import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { useCan } from '@/lib/hooks/use-can';
import { useFrameSearch, useMedia, useReviewLink, type FrameLink, type FrameSearch, type Moment } from '../../api/media';
import { MediaView, type MediaViewHandle } from './media-view';
import { indianTime, place } from './media-words';

const STATES = { CANDIDATE: 'Possible match, not reviewed', CONFIRMED: 'Confirmed by an officer', REJECTED: 'Rejected by an officer' };
const DECISIONS = { CONFIRMED: 'Confirmed', REJECTED: 'Rejected' };

/** A picture has no viewer for the video it was matched with, so its frame opens here. */
function VideoFrame({ link }: { link: FrameLink }) {
  const viewer = useRef<MediaViewHandle>(null);
  useEffect(() => viewer.current?.open({ pts: link.pts }), [link.pts]);
  return <MediaView ref={viewer} fileId={link.video.id} title={link.video.fileName} sound={false} />;
}

function Review({ link }: { link: FrameLink }) {
  const review = useReviewLink();
  const [reason, setReason] = useState('');
  const decide = (decision: 'CONFIRMED' | 'REJECTED') =>
    review.mutate({ linkId: link.id, decision, reason: reason.trim() }, { onSuccess: () => setReason('') });
  const off = review.isPending || reason.trim().length < 5;
  return (
    <div className="space-y-2">
      <label className="block space-y-1">
        <span className="font-medium">{link.reviews.length > 0 ? 'Reason for a new decision' : 'Reason for your decision'}</span>
        <Textarea value={reason} maxLength={1000} placeholder="What you compared in the two pictures" onChange={(event) => setReason(event.target.value)} />
      </label>
      {review.error && <p role="alert" className="text-destructive">{review.error.message}</p>}
      <div className="flex gap-2">
        <Button size="sm" disabled={off} onClick={() => decide('CONFIRMED')}>Same scene</Button>
        <Button size="sm" variant="outline" disabled={off} onClick={() => decide('REJECTED')}>Not the same</Button>
      </div>
    </div>
  );
}

function LinkRow({ link, fileId, onShow }: { link: FrameLink; fileId: string; onShow?: (moment: Moment) => void }) {
  const allowed = useCan('evidence', 'upload');
  const [open, setOpen] = useState(false);
  const inVideo = link.video.id === fileId;
  return (
    <li className="space-y-2 rounded-md border p-3">
      <p className="font-medium break-all">{inVideo ? link.picture.fileName : link.video.fileName}</p>
      <p>{STATES[link.state]}</p>
      <p className="text-muted-foreground">
        Closest frame at {place(link.seconds)}. {link.distance} of 256 points differ, which is not a probability.
        {link.matchingFrames > 1 && ` ${link.matchingFrames} compared frames look like it, from ${place(link.firstSeconds)} to ${place(link.lastSeconds)}.`}
      </p>
      <Button size="sm" variant="outline" onClick={() => (inVideo ? onShow?.({ pts: link.pts }) : setOpen(true))}>
        Show frame at {place(link.seconds)}
      </Button>
      {open && <VideoFrame link={link} />}
      {link.reviews.map((review) => (
        <p key={review.at}>
          {DECISIONS[review.decision]} by {review.by.name ?? `account ${review.by.id}`}, {indianTime(review.at)}: {review.reason}
        </p>
      ))}
      {allowed && <Review link={link} />}
    </li>
  );
}

function searchWords(result: FrameSearch): string {
  if (!result.comparable) return 'This picture is too plain to compare, such as a logo or a blank screen. Nothing was compared.';
  if (result.comparedVideos === 0) return 'No video of this case could be compared.';
  const compared = `${result.comparedFrames} frames of ${result.comparedVideos} ${result.comparedVideos === 1 ? 'video' : 'videos'} were compared.`;
  return result.found === 0
    ? `${compared} None looks like this picture. Frames between them were not compared, so it may still be there.`
    : `${compared} Possible matches: ${result.found}.`;
}

/** Pictures and video frames that look alike. A possible match says nothing until an officer decides. */
export function FrameLinks({ fileId, isPicture, maySearch = true, onShow }: { fileId: string; isPicture: boolean; maySearch?: boolean; onShow?: (moment: Moment) => void }) {
  const media = useMedia(fileId);
  const search = useFrameSearch(fileId);
  const allowed = useCan('evidence', 'startCheck');
  if (media.isPending) return <p role="status" className="text-sm">Loading...</p>;
  if (media.error) return <p role="alert" className="text-sm text-destructive">{media.error.message}</p>;
  const { links } = media.data;
  const videos = new Set(links.filter((link) => link.state !== 'REJECTED').map((link) => link.video.id));

  return (
    <div className="space-y-3 text-sm">
      {isPicture && allowed && maySearch && (
        <Button size="sm" variant="outline" disabled={search.isPending} onClick={() => search.mutate()}>
          {search.isPending ? 'Comparing...' : 'Look for this picture in the videos'}
        </Button>
      )}
      {search.error && <p role="alert" className="text-destructive">{search.error.message}</p>}
      {search.data && (
        <div role="status" className="space-y-1">
          <p>{searchWords(search.data)}</p>
          {search.data.notCompared.length > 0 && (
            <p className="text-attention">Not compared, so nothing is known about them: {search.data.notCompared.map((file) => file.fileName).join(', ')}</p>
          )}
        </div>
      )}
      {links.length === 0 && <p className="text-muted-foreground">{isPicture ? 'No link to a video is recorded.' : 'No link to a picture is recorded. Open a picture of this case to look for it in the videos.'}</p>}
      {videos.size > 1 && (
        <p className="text-attention">{videos.size} videos look like this picture. They may be copies of one recording. Do not count them as separate sources.</p>
      )}
      <ul className="space-y-3">
        {links.map((link) => <LinkRow key={link.id} link={link} fileId={fileId} onShow={onShow} />)}
      </ul>
      {links.length > 0 && <p className="text-xs text-muted-foreground">Found by comparing whole pictures, not faces. A screenshot can be made from any copy of a video.</p>}
    </div>
  );
}
