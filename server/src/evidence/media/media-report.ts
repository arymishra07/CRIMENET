/** What the document service answers about a recording. Anything else is refused, not stored. */
import { z } from 'zod';

const stamp = z.number().int(); // within 2^53, so exact
const timeBase = z.string().regex(/^[1-9]\d{0,9}\/[1-9]\d{0,9}$/);

export const mediaTrack = z.object({
  index: z.number().int(),
  kind: z.enum(['video', 'audio', 'cover', 'other']),
  codec: z.string().nullable(),
  /** One tick of the track's own clock, in seconds. Every `pts` counts these. */
  timeBase,
  startPts: stamp.nullable(),
  durationPts: stamp.nullable(),
  width: z.number().int().nullable().optional(),
  height: z.number().int().nullable().optional(),
  rotation: z.number().int().optional(),
  frames: z.number().int().optional(),
  firstPts: stamp.optional(),
  lastPts: stamp.optional(),
  shortestGap: stamp.nullable().optional(),
  longestGap: stamp.nullable().optional(),
  /** Null: too few frames to say. */
  variableRate: z.boolean().nullable().optional(),
  sampleRate: z.number().int().optional(),
  channels: z.number().int().nullable().optional(),
});

export const mediaClock = z.object({
  /** `file` or `track 0`. */
  place: z.string(),
  field: z.string(),
  /** As it stands in the file. Nobody has checked it. */
  value: z.string(),
  /** Null: the file states no zone. */
  zone: z.string().nullable(),
});

/** The kinds of the document service, `media_kinds.py`. */
const CONTAINERS = [
  'mp4', 'mov', '3gp', 'm4a', 'wav', 'avi', 'flac', 'amr', 'aiff', 'caf', 'flv', 'mp3', 'aac', 'ogg', 'matroska', 'webm', 'asf', 'mpegts', 'mpeg',
  'dav', 'raw mpeg', 'raw h264', 'raw h265',
] as const;

export const mediaReport = z.object({
  tool: z.string(),
  toolVersion: z.string(),
  container: z.enum(CONTAINERS),
  duration: z.string().regex(/^\d+(\.\d+)?$/).nullable(),
  /** The moment on the clock of the time stamps that is second zero. Many cameras go on counting where they were. */
  start: z.string().regex(/^-?\d+(\.\d+)?$/).default('0'),
  tracks: z.array(mediaTrack).min(1),
  audio: z.enum(['PRESENT', 'ABSENT']),
  clocks: z.array(mediaClock),
  problems: z.array(z.enum(['PARTLY_UNREADABLE', 'MORE_PICTURE_TRACKS', 'NO_OWN_TIMES', 'TIMES_JUMP_BACK'])),
});
export type MediaReport = z.infer<typeof mediaReport>;
export type MediaTrack = z.infer<typeof mediaTrack>;

const sha256 = z.string().regex(/^[0-9a-f]{64}$/);

export const readAnswer = mediaReport.extend({ sha256, frameTimes: z.array(stamp).nullable() });

const pictureBits = z.object({ hash: sha256, detail: z.number().int().min(0).max(16) });
export type PictureBits = z.infer<typeof pictureBits>;

export const picturesAnswer = z.object({
  sha256,
  toolVersion: z.string(),
  method: z.enum(['EVERY_SECOND', 'KEY_FRAMES', 'WAVEFORM']),
  /** Some frames could not be decoded. */
  partly: z.boolean(),
  frames: z.array(pictureBits.extend({ pts: stamp })),
  overview: z.string().min(1),
  overviewPts: z.array(stamp),
});

export const fingerprintAnswer = pictureBits.extend({ sha256 });

/** The first picture track, which is the one shown and compared. */
export const pictureTrack = (report: MediaReport): MediaTrack | undefined => report.tracks.find((track) => track.kind === 'video');

/** Seconds from the start of the recording to a picture of its first picture track. */
export function secondsOf(pts: number | bigint, report: MediaReport): number {
  const [ticks, perSecond] = (pictureTrack(report)?.timeBase ?? '1/1').split('/').map(Number);
  // Rounded to a millionth: the start is given that exactly, and 0.30000001 is not a time to show.
  return Math.round(((Number(pts) * ticks!) / perSecond! - Number(report.start)) * 1e6) / 1e6;
}
