import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GrantedFile } from '@/features/access/components/granted-file';
import { FileSheet } from '@/features/evidence/components/detail/file-sheet';
import { isRecording, place, secondsFrom } from '@/features/evidence/components/detail/media-words';

const { GET, POST } = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ apiClient: { GET, POST } }));
vi.mock('@/features/auth/lib/auth-client', () => ({ useSession: () => ({ data: { user: { name: 'Asha Rao' } } }) }));

const ok = (data: unknown) => ({ data: { success: true, data }, response: { status: 200 } });
const clock = { field: 'creation_time', value: '2026-11-02T14:33:21', zone: null };
const report = {
  tool: 'FFmpeg', toolVersion: '8.1.4', container: 'mp4', duration: '83.5', audio: 'ABSENT', problems: [],
  clocks: [{ place: 'file', ...clock }, { place: 'track 0', ...clock }],
  tracks: [{ index: 0, kind: 'video', codec: 'h264', timeBase: '1/1000', startPts: 0, durationPts: 83500, frames: 900, variableRate: true, width: 640, height: 360 }],
};
const link = {
  id: 'link1', state: 'CANDIDATE', picture: { id: 'shot', fileName: 'shot.png' }, video: { id: 'clip', fileName: 'clip.mp4' },
  pts: '12000', seconds: 12, distance: 3, matchingFrames: 4, firstSeconds: 11, lastSeconds: 14, reviews: [] as object[],
};
const read = {
  reading: { readAt: '2026-12-16T04:00:00Z', readerVersion: 'v1', report },
  overview: { method: 'KEY_FRAMES', partly: false, comparedFrames: 42, sha256: 'a', moments: [{ pts: '0', seconds: 0 }, { pts: '40000', seconds: 40 }] },
  playing: { state: 'READY', reason: null, mimeType: 'video/webm', how: 'REDUCED', sha256: 'b' },
  corrections: [] as object[],
  links: [] as object[],
};
const sound = { ...report, container: 'mp4', audio: 'PRESENT', tracks: [{ index: 0, kind: 'audio', codec: 'aac', timeBase: '1/8000', startPts: 0, durationPts: 8000, sampleRate: 8000, channels: 1 }] };
const correction = {
  id: 'c1', startsAt: '2026-11-02T09:03:21Z', enteredAs: '2026-11-02T14:33:21+05:30', source: 'Seizure memo 12', reason: 'Recorder was fast',
  by: { id: 'u1', name: 'Asha Rao' }, at: '2026-12-16T04:00:00Z',
};

let media: typeof read | Record<string, unknown>;
let type: string;
let locked: boolean;
let rights: object[];

beforeEach(() => {
  [media, type, locked, rights] = [read, 'video/mp4', false, [{ resource: 'evidence', action: 'upload' }, { resource: 'evidence', action: 'startCheck' }]];
  GET.mockReset();
  POST.mockReset();
  URL.createObjectURL = vi.fn(() => 'blob:frame');
  URL.revokeObjectURL = vi.fn();
  Element.prototype.scrollIntoView = vi.fn();
  GET.mockImplementation(async (path: string, options?: { params: { query?: { at?: string; pts?: string } } }) => {
    if (path === '/api/me/permissions') return ok(rights);
    if (path === '/api/evidence/{id}') return ok({ evidence: { id: 'ev1', originalFileName: 'clip.mp4', detectedMimeType: type, sha256Hash: '', sizeBytes: '9', locked }, entities: [] });
    if (path === '/api/evidence/{id}/timeline') return ok({ timeline: [{ id: 's', stage: 'MEDIA_READ', status: 'ERROR', error: 'The file is damaged.' }] });
    if (path === '/api/evidence/{id}/viewer-session') return ok({ tokenId: 'tok' });
    if (path === '/api/evidence/{id}/media') return ok(media);
    const { at, pts } = options!.params.query!;
    if (Number(at) > 100) return { error: { message: 'The recording ends before this time.' }, response: { status: 400, headers: new Headers() } };
    const place = at || pts ? { 'X-Media-Seconds': at ?? String(Number(pts) / 1000), 'X-Media-Previous': '11900' } : undefined;
    return { data: new Blob(['png']), response: { status: 200, headers: new Headers(place) } };
  });
});
afterEach(cleanup);

const show = (panel: React.ReactNode) =>
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{panel}</QueryClientProvider>);
const open = () => show(<FileSheet file={{ id: 'ev1', title: 'clip.mp4', uploadedAt: '2026-12-16T04:00:00Z' }} onClose={() => {}} />);
const press = async (name: string) => fireEvent.click(await screen.findByRole('button', { name }));
const views = () => GET.mock.calls.filter(([path]) => path === '/api/evidence/{id}/media/view').map(([, o]) => ({ id: o.params.path.id, ...o.params.query }));

describe('times', () => {
  it('are read and written as minutes and seconds', () => {
    expect(['1:23.5', '83.5', '0:01:23.5', '90', '1:60', '1:75:00', '', 'abc', '-1'].map(secondsFrom)).toEqual([83.5, 83.5, 83.5, 90, null, null, null, null, null]);
    expect([0, 1.5, 83.5, 59.9996, 3661.25].map(place)).toEqual(['0:00', '0:01.5', '1:23.5', '1:00', '1:01:01.25']);
  });
});

describe('a video in the file panel', () => {
  it('opens the overview, a typed time, and the frames beside it', async () => {
    open();
    await press('View overview');
    expect(await screen.findByRole('img', { name: 'Overview of clip.mp4' })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Time in the recording'), { target: { value: '0:12' } });
    await press('Go to time');
    expect(await screen.findByRole('img', { name: 'Frame at 0:12 of clip.mp4' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Next frame' })).toBeDisabled();
    await press('Previous frame');
    await screen.findByText('Frame at 0:11.9');
    await press('0:40');
    await screen.findByText('Frame at 0:40');
    expect(views()).toEqual([{ id: 'ev1', token: 'tok' }, { id: 'ev1', token: 'tok', at: '12' }, { id: 'ev1', token: 'tok', pts: '11900' }, { id: 'ev1', token: 'tok', pts: '40000' }]);
  });

  it('keeps the last frame when the next is refused, and says why', async () => {
    open();
    await press('0:40');
    await screen.findByText('Frame at 0:40');
    fireEvent.change(screen.getByLabelText('Time in the recording'), { target: { value: 'later' } });
    await press('Go to time');
    expect(screen.getByRole('alert')).toHaveTextContent('Write the time as minutes and seconds');
    fireEvent.change(screen.getByLabelText('Time in the recording'), { target: { value: '5:00' } });
    await press('Go to time');
    expect(await screen.findByText('The recording ends before this time.')).toBeInTheDocument();
    expect(screen.getByText('Frame at 0:40')).toBeInTheDocument();
  });

  it('says that nothing here proves the recording genuine or altered', async () => {
    open();
    const note = await screen.findByText(/does not say whether the recording is genuine or altered/);
    expect(note).toHaveTextContent('Content Credentials, C2PA) are not checked here');
    expect(note).toHaveTextContent('compresses it again, so neither proves anything');
    expect(note).toHaveTextContent('Nobody is recognised by face or voice');
  });

  it('gives the clock as it stands once, with its zone unknown, and says there is no sound track', async () => {
    open();
    expect(await screen.findByText(/In the file \(creation_time, file, track 0\)/)).toHaveTextContent('2026-11-02T14:33:21, time zone not known. Not checked.');
    expect(screen.getByText(/This file has no sound track/)).toBeInTheDocument();
    expect(screen.getByText(/frames at uneven intervals/)).toBeInTheDocument();
    expect(screen.getByText(/a scene between them can be missed/)).toBeInTheDocument();
  });

  it('says that reading failed, never that nothing was found', async () => {
    media = { ...read, reading: null, overview: null };
    open();
    expect(await screen.findByText(/Nothing has been read from this recording. The steps below say/)).toBeInTheDocument();
    expect(await screen.findByText('Tracks and times read: Failed')).toBeInTheDocument();
    expect(screen.queryByText('The file holds no date or time.')).not.toBeInTheDocument();
  });

  it('shows Indian time only from a correction, beside the time in the file', async () => {
    media = { ...read, corrections: [correction] };
    open();
    expect(await screen.findByText(/Latest correction: the recording starts at 2 Nov 2026, 2:33:21/)).toBeInTheDocument();
    expect(screen.getByText('2026-11-02T14:33:21')).toBeInTheDocument();
    await press('0:40');
    expect(await screen.findByText(/^Frame at 0:40/)).toHaveTextContent(/2 Nov 2026, 2:34:01.pm IST, by the latest clock correction/);
  });

  it('sends a correction as Indian time, with what it rests on', async () => {
    POST.mockResolvedValue(ok({ id: 'c1' }));
    open();
    await press('Correct the clock');
    fireEvent.change(screen.getByLabelText(/Real time at 0:00/), { target: { value: '2026-11-02T14:33:21' } });
    fireEvent.change(screen.getByLabelText('What does this rest on?'), { target: { value: 'Seizure memo 12' } });
    expect(screen.getByRole('button', { name: 'Save correction' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/Why is the clock/), { target: { value: 'Recorder was fast' } });
    await press('Save correction');
    await waitFor(() => expect(POST).toHaveBeenCalledWith('/api/evidence/{id}/media/clock-corrections', expect.objectContaining({
      body: { startsAt: '2026-11-02T14:33:21+05:30', source: 'Seizure memo 12', reason: 'Recorder was fast' },
    })));
    expect(await screen.findByRole('button', { name: 'Correct the clock' })).toBeInTheDocument();
  });

  it('plays the copy with the name of the officer over it, and opens the exact frame of the original', async () => {
    const pause = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
    media = { ...read, corrections: [correction] };
    open();
    const player = await screen.findByLabelText<HTMLVideoElement>('Video of clip.mp4');
    expect(player).toHaveAttribute('src', '/api/evidence/ev1/media/playing-copy');
    expect(player).toHaveAttribute('controlslist', expect.stringContaining('nodownload nofullscreen'));
    expect(screen.getAllByText('Asha Rao').length).toBeGreaterThan(1);
    expect(screen.getByText(/This copy is smaller than the original.*It is not the evidence itself. Playing is recorded with your name/)).toBeInTheDocument();
    player.currentTime = 40;
    fireEvent.timeUpdate(player);
    expect(screen.getByText(/^At 0:40/)).toHaveTextContent(/2 Nov 2026, 2:34:01.pm IST, by the latest clock correction/);
    await press('Exact frame of the original');
    await screen.findByRole('img', { name: 'Frame at 0:40 of clip.mp4' });
    expect(pause).toHaveBeenCalled();
    expect(views()).toEqual([{ id: 'ev1', token: 'tok', at: '40' }]);
  });

  it('says it when playing breaks off, and tries again', async () => {
    const load = vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
    open();
    fireEvent.error(await screen.findByLabelText('Video of clip.mp4'));
    expect(screen.getByRole('alert')).toHaveTextContent('The recording could not be played.');
    await press('Try again');
    expect(load).toHaveBeenCalled();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it.each([
    ['NOT_MADE', null, /There is no copy that plays yet/],
    ['FAILED', 'This recording is too long for a copy that plays in a browser.', /cannot be played here: This recording is too long for a copy/],
    ['SWITCHED_OFF', null, /Playing is switched off on this server/],
  ])('without a copy (%s) it says why, and the moments still open', async (state, reason, words) => {
    media = { ...read, playing: { state, reason, mimeType: null, how: null, sha256: null } };
    open();
    expect(await screen.findByText(words)).toBeInTheDocument();
    expect(screen.queryByLabelText('Video of clip.mp4')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'View overview' })).toBeEnabled();
  });

  it('says that the times are counted, or jump back', async () => {
    media = { ...read, reading: { ...read.reading, report: { ...report, problems: ['NO_OWN_TIMES', 'TIMES_JUMP_BACK'] } } };
    open();
    expect(await screen.findByText(/The file states no times/)).toBeInTheDocument();
    expect(screen.getByText(/The times in the file jump back/)).toBeInTheDocument();
  });

  it('jumps to the frame of a link', async () => {
    media = { ...read, links: [{ ...link, video: { id: 'ev1', fileName: 'clip.mp4' } }] };
    open();
    expect(await screen.findByText('Possible match, not reviewed')).toBeInTheDocument();
    await press('Show frame at 0:12');
    await screen.findByText('Frame at 0:12');
    expect(views()).toEqual([{ id: 'ev1', token: 'tok', pts: '12000' }]);
  });

  it('shows no picture of a locked file, and no form to someone who may only read', async () => {
    [locked, rights] = [true, []];
    open();
    await screen.findByText(/This file has no sound track/);
    expect(screen.queryByRole('button', { name: 'View overview' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Video of clip.mp4')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Correct the clock' })).not.toBeInTheDocument();
  });
});

describe('a picture in the file panel', () => {
  beforeEach(() => {
    type = 'image/png';
    media = { reading: null, overview: null, corrections: [], links: [link, { ...link, id: 'link2', video: { id: 'copy', fileName: 'copy.mp4' } }] };
  });

  it('does not let two videos with one scene pass as two sources', async () => {
    open();
    expect(await screen.findByText(/2 videos look like this picture. They may be copies of one recording. Do not count them as separate sources/)).toBeInTheDocument();
  });

  it('opens the frame of the video, and records a decision only with a reason', async () => {
    media = { ...(media as typeof read), links: [link] };
    POST.mockResolvedValue(ok({ decision: 'REJECTED' }));
    open();
    await press('Show frame at 0:12');
    await screen.findByRole('img', { name: 'Frame at 0:12 of clip.mp4' });
    expect(views()).toEqual([{ id: 'clip', token: 'tok', pts: '12000' }]);
    expect(screen.getByRole('button', { name: 'Same scene' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Reason for your decision'), { target: { value: 'Another street' } });
    await press('Not the same');
    await waitFor(() => expect(POST).toHaveBeenCalledWith('/api/evidence/media-links/{linkId}/review', expect.objectContaining({
      params: { path: { linkId: 'link1' } }, body: { decision: 'REJECTED', reason: 'Another street' },
    })));
  });

  it.each([
    [{ comparable: false, comparedVideos: 0, comparedFrames: 0, notCompared: [], found: 0 }, 'too plain to compare'],
    [{ comparable: true, comparedVideos: 0, comparedFrames: 0, notCompared: [{ id: 'x', fileName: 'bad.mp4' }], found: 0 }, 'nothing is known about them: bad.mp4'],
    [{ comparable: true, comparedVideos: 1, comparedFrames: 42, notCompared: [], found: 0 }, 'Frames between them were not compared, so it may still be there.'],
  ])('says what a search did and did not compare', async (result, words) => {
    POST.mockResolvedValue(ok(result));
    open();
    await press('Look for this picture in the videos');
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(words));
  });
});

it('every kind of video and sound has this panel', () => {
  expect(['video/mp4', 'video/x-dav', 'audio/amr', 'audio/ogg', 'image/png', 'application/pdf', ''].map(isRecording)).toEqual([true, true, true, true, false, false, false]);
});

it('sound in an MP4 is played and drawn, and has no frames to step through', async () => {
  media = { ...read, overview: null, reading: { ...read.reading, report: sound }, playing: { ...read.playing, how: 'SOUND', mimeType: 'audio/mp4' } };
  open();
  fireEvent.change(await screen.findByLabelText('Time in the recording'), { target: { value: '3' } });
  await press('Go to time');
  expect(await screen.findByText('Sound around 0:03')).toBeInTheDocument();
  expect(screen.getByLabelText('Sound of clip.mp4').tagName).toBe('AUDIO');
  expect(screen.getByText(/Here the sound is drawn/)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Exact frame of the original' })).not.toBeInTheDocument();
  expect(screen.queryByText(/cannot be compared with pictures/)).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Next frame' })).not.toBeInTheDocument();
});

it('a file opened under a grant shows its pictures and asks for nothing else about it', async () => {
  show(<GrantedFile fileId="ev1" title="clip.mp4" onClose={() => {}} />);
  await press('View overview');
  expect(await screen.findByRole('img', { name: 'Overview of clip.mp4' })).toBeInTheDocument();
  expect(screen.getByText(/does not say whether the recording is genuine/)).toBeInTheDocument();
  expect(GET.mock.calls.map(([path]) => path)).not.toContain('/api/evidence/{id}/media');
});
