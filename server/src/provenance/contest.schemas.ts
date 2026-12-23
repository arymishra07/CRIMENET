/** An officer who does not agree with a result says what is right and on what basis. The check answers with its own result. */
import { z } from 'zod';
import '../openapi/setup.js';
import { LONGEST_CALCULATION } from '../finance/calculation.js';
import { FindingOutcome, ReviewDecision } from '../generated/prisma/client.js';
import { correctionBodySchema, correctionSchema, SECOND_STATES, secondAnswerSchema } from './correction.schemas.js';
import { sourceLocatorSchema } from './source-locator.js';

const words = (missing: string) => z.string().trim().min(1, missing).max(2000);
/** INCONCLUSIVE: it cannot be said from these papers. */
export const OFFICER_SAYS = ['SUPPORTED', 'CONTRADICTED', 'INCONCLUSIVE'] as const;
export const BASES = ['VALUE_READ_WRONG', 'OTHER_FILE', 'RULE_DOES_NOT_FIT', 'CALCULATION', 'OUTSIDE_KNOWLEDGE'] as const;
export const ANSWERS = ['AGREES_WITH_OFFICER', 'RESULT_STANDS', 'CANNOT_BE_SETTLED'] as const;
export type RecheckAnswer = (typeof ANSWERS)[number];

const { field, value, place, expected } = correctionBodySchema.shape;
const positive = z.number().int().positive();
export const contestBodySchema = z.strictObject({
  says: z.enum(OFFICER_SAYS),
  reason: words('Say why you do not agree.'),
  basis: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('VALUE_READ_WRONG'), claimId: z.string().min(1).max(100), field, value, place, expected }),
    z.strictObject({
      kind: z.literal('OTHER_FILE'), evidenceFileId: z.string().min(1, 'Choose the file.').max(100),
      place: z.union([z.strictObject({ page: positive }), z.strictObject({ row: positive })]),
    }),
    z.strictObject({ kind: z.literal('RULE_DOES_NOT_FIT'), requirement: z.string().min(1, 'Choose what does not fit.').max(50) }),
    z.strictObject({ kind: z.literal('CALCULATION'), calculation: z.string().trim().min(1, 'Give the calculation.').max(LONGEST_CALCULATION) }),
    z.strictObject({ kind: z.literal('OUTSIDE_KNOWLEDGE'), statement: words('Say what you know.'), how: words('Say how you came to know it.') }),
  ]),
  /** How many times this result had been contested when the officer looked at it. */
  expectedContests: z.number().int().min(0),
});
export type ContestBody = z.infer<typeof contestBodySchema>;

const person = z.object({ id: z.string(), name: z.string() });
export const recheckSchema = z.object({
  answer: z.enum(ANSWERS),
  /** What the rule gives with the basis applied. */
  outcome: z.enum(FindingOutcome),
  because: z.string(),
  steps: z.array(z.object({
    what: z.string(), found: z.string(),
    /** Null: it cannot be said. */
    holds: z.boolean().nullable(),
    places: z.array(z.object({ evidenceFileId: z.string(), locator: sourceLocatorSchema.nullable() })),
  })),
  missing: z.array(z.string()),
  nextStep: z.string(),
}).openapi('Recheck');
export type Recheck = z.infer<typeof recheckSchema>;

export const contestSchema = z.object({
  id: z.string(),
  findingId: z.string(),
  /** The result the officer contests. It stays as it is. */
  outcome: z.enum(FindingOutcome),
  says: z.enum(OFFICER_SAYS),
  reason: z.string(),
  basis: z.object({
    kind: z.enum(BASES), text: z.string(), evidenceFileId: z.string().nullable(), locator: sourceLocatorSchema.nullable(), correctionId: z.string().nullable(),
  }),
  by: person,
  at: z.string(),
  /** FOLLOWED: the same result was contested again. OUTDATED: a newer check has taken the place of the result. */
  standing: z.enum(['STANDS', 'FOLLOWED', 'OUTDATED']),
  /** Null: the check broke off, and says nothing. `error` says why. */
  recheck: recheckSchema.nullable(),
  checkedAt: z.string().nullable(),
  error: z.string().nullable(),
  state: z.enum(['AGREED', 'DIFFER', 'BROKE_OFF']),
  secondOfficer: z.enum(SECOND_STATES),
  answer: secondAnswerSchema.nullable(),
}).openapi('Contest');
export type ContestView = z.infer<typeof contestSchema>;
export const contestMadeSchema = z.object({
  contest: contestSchema,
  /** The same basis was checked before on this result: this is the answer from then. */
  answeredBefore: z.boolean(),
});

/** Everything in a case that a second officer has to look at. */
const waitingSchema = z.object({
  kind: z.enum(['CORRECTION', 'DECISION', 'CONTEST']),
  id: z.string(),
  by: person,
  at: z.string(),
  reason: z.string(),
  /** Somebody else than the author, who may review this case. */
  mayAnswer: z.boolean(),
  correction: correctionSchema.optional(),
  decision: z.object({
    decision: z.enum(ReviewDecision), findingId: z.string(), outcome: z.enum(FindingOutcome), withCorrection: z.boolean(), scope: z.record(z.string(), z.unknown()),
  }).optional(),
  contest: contestSchema.optional(),
}).openapi('WaitingForSecondOfficer');
export const correctionListSchema = z.object({ corrections: z.array(correctionSchema), waiting: z.array(waitingSchema), /** Who asked, so that a screen can offer them to take back their own. */ askedBy: z.string() });
export type CorrectionList = z.infer<typeof correctionListSchema>;
