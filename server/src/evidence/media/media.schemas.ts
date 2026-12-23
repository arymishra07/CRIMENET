/** What the web app sends and gets about recordings. */
import { z } from 'zod';
import { mediaReport } from './media-report.js';

const reason = z.string().trim().min(5, 'Give a reason').max(1000);

export const clockCorrectionBody = z.object({
  /** The real time at which the recording starts. An offset has to be given; none is assumed. */
  startsAt: z.iso.datetime({ offset: true, error: 'Give the date and time with its offset, such as 2026-11-02T14:33:21+05:30' }),
  /** What it rests on, such as a seizure memo or a comparison with a known clock. */
  source: z.string().trim().min(5, 'Say what this rests on').max(1000),
  reason,
});

export const linkReviewBody = z.object({ decision: z.enum(['CONFIRMED', 'REJECTED']), reason });

/** `at` in seconds since the start, or `pts` for one exact frame. Neither: the stored overview. */
export const momentQuery = z
  .object({
    token: z.string().min(1, 'Viewer token required'),
    at: z.coerce.number().min(0).max(8 * 3600).optional(),
    pts: z.coerce.number().int().optional(),
  })
  .refine((query) => query.at === undefined || query.pts === undefined, 'Give a time or a frame, not both');

const officer = z.object({ id: z.string(), name: z.string().nullable() });

/** PICTURES_AS_RECEIVED: only put into another box. REDUCED: smaller and compressed again. SOUND: sound only. */
export const howPlayed = z.enum(['PICTURES_AS_RECEIVED', 'REDUCED', 'SOUND']);

export const mediaView = z.object({
  /** Null: not read yet, or it could not be read. The steps of the file say which. */
  reading: z.object({ readAt: z.string(), readerVersion: z.string(), report: mediaReport }).nullable(),
  overview: z
    .object({
      method: z.string(),
      partly: z.boolean(),
      comparedFrames: z.number(),
      sha256: z.string(),
      moments: z.array(z.object({ pts: z.string(), seconds: z.number() })),
    })
    .nullable(),
  /** The copy that plays in the browser. `state` says why there is none. */
  playing: z.object({
    state: z.enum(['READY', 'NOT_MADE', 'SWITCHED_OFF', 'FAILED']),
    /** For FAILED. */
    reason: z.string().nullable(),
    mimeType: z.string().nullable(),
    how: howPlayed.nullable(),
    sha256: z.string().nullable(),
  }),
  /** Officers' statements about the real time, newest first. The clocks in `report` stay as they are. */
  corrections: z.array(
    z.object({ id: z.string(), startsAt: z.string(), enteredAs: z.string(), source: z.string(), reason: z.string(), by: officer, at: z.string() }),
  ),
  links: z.array(
    z.object({
      id: z.string(),
      state: z.enum(['CANDIDATE', 'CONFIRMED', 'REJECTED']),
      picture: z.object({ id: z.string(), fileName: z.string() }),
      video: z.object({ id: z.string(), fileName: z.string() }),
      pts: z.string(),
      seconds: z.number(),
      /** Of 256 bits, how many differ. Not a probability. */
      distance: z.number(),
      matchingFrames: z.number(),
      firstSeconds: z.number(),
      lastSeconds: z.number(),
      reviews: z.array(z.object({ decision: z.enum(['CONFIRMED', 'REJECTED']), reason: z.string(), by: officer, at: z.string() })),
    }),
  ),
});
export type MediaView = z.infer<typeof mediaView>;

export const frameSearchAnswer = z.object({
  comparable: z.boolean(),
  comparedVideos: z.number(),
  comparedFrames: z.number(),
  notCompared: z.array(z.object({ id: z.string(), fileName: z.string() })),
  found: z.number(),
});
