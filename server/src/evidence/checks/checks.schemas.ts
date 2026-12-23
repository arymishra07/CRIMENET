/** What the checks of one file say, side by side. Nothing here adds them up: there is no score and no vote. */
import { z } from 'zod';
import '../../openapi/setup.js';

export const CHECK_STATES = ['NO_PROBLEM_FOUND', 'PROBLEM', 'NEEDS_OFFICER', 'NOT_FINISHED', 'FAILED', 'NOT_POSSIBLE'] as const;
export type CheckState = (typeof CHECK_STATES)[number];
/** From the worst to the best. The first that applies is the headline. */
export const HEADLINES = ['LOCKED', 'PROBLEM', 'CLASH', 'NEEDS_OFFICER', 'NOT_COMPLETE', 'NO_CHECKS', 'NO_PROBLEM_FOUND'] as const;
export type HeadlineState = (typeof HEADLINES)[number];
/** Where on the screen something is shown. */
export const PARTS = ['FILE', 'INTEGRITY', 'SIGNATURES', 'TIMES', 'TEXT', 'RECORDING', 'STEPS', 'AMOUNTS', 'REFERENCES', 'LINKS', 'OTHER'] as const;
export const QUESTIONS = ['AS_SIGNED', 'AS_RECEIVED', 'VALUE_AGREES', 'TOTAL_OF_PAPER', 'PAGE_SAYS', 'WHEN_MADE', 'MAY_BE_USED', 'IS_FIR'] as const;

const placeSchema = z.object({
  part: z.enum(PARTS), evidenceFileId: z.string(),
  /** Physical page of the file. Null: none is known, or the whole file is meant. */
  page: z.number().nullable(),
});
export type CheckPlace = z.infer<typeof placeSchema>;
const namedPlace = placeSchema.extend({ fileName: z.string().nullable() });
const ruleSchema = z.object({ id: z.string(), version: z.string() });

export const fileCheckSchema = z.object({
  id: z.string(),
  name: z.string(),
  /** What was checked, where that is more than the file itself. Null also when the file is locked. */
  of: z.string().nullable(),
  state: z.enum(CHECK_STATES),
  /** One sentence. It repeats nothing that was read out of the file. */
  says: z.string(),
  place: namedPlace,
  at: z.string().nullable(),
  rule: ruleSchema.nullable(),
  findingId: z.string().nullable(),
}).openapi('FileCheck');
export type FileCheck = z.infer<typeof fileCheckSchema>;

const sideSchema = z.object({
  check: z.string(),
  text: z.string(),
  /** What was read there. Null when nothing was, or when that file is locked. */
  read: z.string().nullable(),
  place: namedPlace,
  at: z.string().nullable(),
  rule: ruleSchema.nullable(),
});

export const clashSchema = z.object({
  key: z.string(),
  kind: z.enum(QUESTIONS),
  question: z.string(),
  /** What the question is about, where that is more than the file itself. */
  of: z.string().nullable(),
  sides: z.array(sideSchema).length(2),
  why: z.string(),
  /** Findings that take part. None of them can be accepted without this clash in view. */
  results: z.array(z.string()),
  /** ANSWERED: an officer has decided with the clash in view, or explained it. Both answers stay as they are. */
  state: z.enum(['OPEN', 'ANSWERED']),
  answer: z.object({ by: z.string(), at: z.string(), reason: z.string() }).nullable(),
}).openapi('CheckClash');
export type ClashView = z.infer<typeof clashSchema>;

export const headlineSchema = z.object({
  state: z.enum(HEADLINES),
  text: z.string(),
  /** Points on which checks do not agree and nobody has decided yet. */
  clashes: z.number(),
  /** Checks that gave no result: not finished, failed, or not possible. Never left out. */
  notRun: z.array(z.string()),
});
export type Headline = z.infer<typeof headlineSchema>;

export const fileChecksQuery = z.object({
  /** A result that is about to be accepted: the clashes it would take part in are then among the answers. */
  accepting: z.string().trim().min(1).max(100).optional(),
});

export const fileChecksSchema = z.object({
  headline: headlineSchema,
  clashes: z.array(clashSchema),
  checks: z.array(fileCheckSchema),
  note: z.string(),
}).openapi('FileChecks');
export type FileChecks = z.infer<typeof fileChecksSchema>;
