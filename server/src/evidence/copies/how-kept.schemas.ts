/** What the screen says about where a file lies and when it was last compared. No name of the store and no fingerprint. */
import { z } from 'zod';
import { SCAN_STATES } from '../scan-state.js';

const time = z.string().nullable().describe('ISO 8601, UTC');
const compared = { comparedAt: time, matches: z.boolean().nullable().describe('Null: not compared yet') };

export const howKeptSchema = z.object({
  received: z.object({ at: z.string(), by: z.string().nullable() }),
  scan: z.object({ state: z.enum(SCAN_STATES), scanner: z.string().nullable() }),
  original: z.object({
    state: z.enum(['KEPT', 'WAITS', 'DIFFERS', 'STORED_BEFORE']).describe('WAITS: no scan has cleared the file, so it is still where it came in. STORED_BEFORE: it was stored before copies were made'),
    keptAt: time, ...compared,
  }),
  working: z.object({
    state: z.enum(['MADE', 'NOT_MADE', 'REMOVED', 'TOO_LARGE']).describe('TOO_LARGE: a recording is not stored twice. Its reader makes a temporary copy each time and compares that'),
    madeAt: time, fromOriginal: z.boolean(), ...compared,
  }),
});
export type HowKept = z.infer<typeof howKeptSchema>;

/** REPLACED: it had been changed, and was made again from the original. */
export const WORKING_CHECKS = ['MATCH', 'REPLACED', 'NOT_MADE', 'NOT_CHECKED'] as const;
export type WorkingCheck = (typeof WORKING_CHECKS)[number];
