/** What the web app sends and gets about the time before an upload. */
import { z } from 'zod';
import { fileTime } from './stored-times.js';

const said = z.string().trim().max(300).transform((text) => text || undefined).optional();

/** An officer's own statement. Nothing in it is checked, and every part may be left out, but not all of them. */
export const collectionBody = z
  .object({
    /** With its offset; none is assumed. */
    collectedAt: z.iso.datetime({ offset: true, error: 'Give the date and time of collection with its offset, such as 2026-12-21T14:30+05:30' }).optional(),
    collectedBy: said,
    /** On what device, or from whom. */
    source: said,
  })
  .refine((given) => given.collectedAt || given.collectedBy || given.source, 'Say when, by whom, or from what the file was collected')
  .refine((given) => !given.collectedAt || Date.parse(given.collectedAt) <= Date.now() + 5 * 60_000, 'The collection cannot be in the future');
export type CollectionBody = z.infer<typeof collectionBody>;

/** The statement as an upload carries it: one JSON field ahead of the file. Undefined: nothing was stated. */
export const collectionField = (field: string | undefined) =>
  field === undefined ? undefined : z.preprocess((text) => { try { return JSON.parse(String(text)); } catch { return null; } }, collectionBody).safeParse(field);

export const explanationBody = z.object({ explanation: z.string().trim().min(5, 'Write what explains it').max(1000) });

const officer = z.object({ id: z.string(), name: z.string().nullable() });
const code = z.enum(['NO_TIME', 'FUTURE', 'BEFORE_OFFENCE', 'LONG_GAP', 'AFTER_COLLECTION']);

export const timesView = z.object({
  uploadedAt: z.string(),
  /** What the file says about itself. ERROR and NOT_READ are not "no time". */
  file: z.object({ state: z.enum(['FOUND', 'NONE', 'ERROR', 'NOT_READ']), times: z.array(fileTime), error: z.string().nullable(), readAt: z.string().nullable() }),
  /** Officers' statements, newest first. The newest counts. */
  collections: z.array(z.object({
    id: z.string(), collectedAt: z.string().nullable(), enteredAs: z.string().nullable(), collectedBy: z.string().nullable(), source: z.string().nullable(), by: officer, at: z.string(),
  })),
  /** Newest first. */
  explanations: z.array(z.object({ id: z.string(), codes: z.array(z.string()), explanation: z.string(), by: officer, at: z.string() })),
  /** NOT_KNOWN: the file's own times could not be read or were not read yet. The mark locks nothing. */
  mark: z.object({ state: z.enum(['NOT_EXPLAINED', 'EXPLAINED', 'NOTHING_OPEN', 'NOT_KNOWN']), open: z.array(z.object({ code, text: z.string() })) }),
  lines: z.array(z.object({ origin: z.enum(['FILE', 'OFFICER', 'SERVER']), text: z.string() })),
  note: z.string(),
});
export type TimesView = z.infer<typeof timesView>;
