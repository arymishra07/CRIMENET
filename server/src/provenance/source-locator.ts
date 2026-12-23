/** Where in a source file a value stands. A place that is not known is null; none is ever guessed. */
import { z } from 'zod';

const page = z.strictObject({
  kind: z.literal('page'),
  /** Physical page of the file, blank pages counted. */
  page: z.number().int().positive(),
  /** Left, top, right, bottom on the page as it is shown, after its rotation. Null: the page only. */
  rect: z.tuple([z.number(), z.number(), z.number(), z.number()]).nullable(),
  pageWidth: z.number().positive().optional(),
  pageHeight: z.number().positive().optional(),
  rotation: z.number().int().optional(),
  units: z.literal('pt').optional(),
  origin: z.literal('top-left').optional(),
});

const row = z.strictObject({
  kind: z.literal('row'),
  /** Line of a text file, or row of a sheet, as a spreadsheet numbers it. */
  row: z.number().int().positive(),
  sheet: z.string().nullable(),
  column: z.string().nullable(),
});

const time = z.strictObject({ kind: z.literal('time'), startMs: z.number().nonnegative(), endMs: z.number().nonnegative() });

/** Stored without the file it is in: the observation names that, and the database checks its case. */
export const sourcePlaceSchema = z
  .discriminatedUnion('kind', [page, row, time])
  .refine((place) => place.kind !== 'time' || place.endMs >= place.startMs, 'The end is before the start.');
export type SourcePlace = z.infer<typeof sourcePlaceSchema>;

const file = { evidenceFileId: z.string(), sha256: z.string() };
export const sourceLocatorSchema = z.discriminatedUnion('kind', [page.extend(file), row.extend(file), time.extend(file)]);
export type SourceLocator = z.infer<typeof sourceLocatorSchema>;
