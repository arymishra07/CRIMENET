/** What the endpoints for corrections and for the second officer take and give. */
import { z } from 'zod';
import '../openapi/setup.js';
import { COMPARISON_STATES, CORRECTABLE } from '../finance/correct-value.js';
import { SecondAnswer } from '../generated/prisma/client.js';
import { sourceLocatorSchema } from './source-locator.js';

const words = (missing: string) => z.string().trim().min(1, missing).max(2000);

export const correctionBodySchema = z.strictObject({
  field: z.enum(CORRECTABLE),
  /** As the officer reads it on the page. */
  value: z.string().trim().min(1, 'Give the value you read.').max(300),
  place: z.strictObject({
    page: z.number().int().positive(),
    /** Left, top, right, bottom on the page. Null: the page only. */
    rect: z.tuple([z.number(), z.number(), z.number(), z.number()]).refine(([x0, top, x1, bottom]) => x1 > x0 && bottom > top, 'The place has no size.').nullable(),
  }),
  why: words('Say why the value has to be corrected.'),
  /** The correction of this field the officer had in front of them, or null when there was none. */
  expected: z.string().max(100).nullable(),
});
export type CorrectionBody = z.infer<typeof correctionBodySchema>;

export const withdrawBodySchema = z.strictObject({ reason: words('Give a reason for taking the correction back.') });
export const secondReviewBodySchema = z.strictObject({ answer: z.enum(SecondAnswer), reason: words('Give a reason for your answer.') });

const person = z.object({ id: z.string(), name: z.string() });

export const secondAnswerSchema = z.object({ answer: z.enum(SecondAnswer), reason: z.string(), by: person, at: z.string() }).openapi('SecondAnswer');
/** NOT_ANSWERED: one was needed, and the record was withdrawn or replaced before anybody answered. */
export const SECOND_STATES = ['NOT_NEEDED', 'WAITING', 'CONFIRMED', 'REFUSED', 'NOT_ANSWERED'] as const;
export type SecondState = (typeof SECOND_STATES)[number];

/** An officer's own statement about one value. The reading it speaks about stays as it was. */
export const correctionSchema = z.object({
  id: z.string(),
  evidenceFileId: z.string(),
  field: z.enum(CORRECTABLE),
  /** What the reader made of it; null when it found nothing certain. */
  read: z.string().nullable(),
  corrected: z.string(),
  typed: z.string(),
  locator: sourceLocatorSchema,
  why: z.string(),
  by: person,
  at: z.string(),
  /** The correction beside what was read on the page. A difference is a reason for a second look, and nothing more. */
  comparison: z.object({
    state: z.enum(COMPARISON_STATES), code: z.string(), because: z.string(), text: z.string().nullable(), picture: z.string().nullable(),
  }),
  /** OUTDATED: the file was read again since, with another result. */
  standing: z.enum(['STANDS', 'REPLACED', 'WITHDRAWN', 'OUTDATED']),
  withdrawn: z.object({ reason: z.string(), at: z.string() }).nullable(),
  secondOfficer: z.enum(SECOND_STATES),
  answer: secondAnswerSchema.nullable(),
  /** False while a second officer is needed and has not confirmed it. */
  counts: z.boolean(),
}).openapi('Correction');
export type CorrectionView = z.infer<typeof correctionSchema>;

/** Of a result that rests on corrections. Only one that COUNTS may be taken as a result of the case. */
export const correctionStateSchema = z.enum(['COUNTS', 'WAITING', 'REFUSED', 'NO_LONGER']);
export type CorrectionState = z.infer<typeof correctionStateSchema>;

export const correctionMadeSchema = z.object({
  correction: correctionSchema,
  /** Results that were worked out again. */
  checkedAgain: z.number(),
  /** Checks that broke off. They are listed with the results and can be started again. */
  brokeOff: z.number(),
});
