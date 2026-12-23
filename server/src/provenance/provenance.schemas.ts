/** What the claim and finding endpoints take and give. */
import { z } from 'zod';
import '../openapi/setup.js';
import { FindingOutcome, FindingSourceRole, ReviewDecision } from '../generated/prisma/client.js';
import { contestSchema } from './contest.schemas.js';
import { correctionSchema, correctionStateSchema, SECOND_STATES, secondAnswerSchema } from './correction.schemas.js';
import { sourceLocatorSchema } from './source-locator.js';

const paging = {
  /** Also those that a newer run has replaced. */
  includeReplaced: z.stringbool().optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(50),
};
export const listClaimsQuerySchema = z.object({ kind: z.string().trim().min(1).max(100).optional(), ...paging });
export const listFindingsQuerySchema = z.object({
  outcome: z.enum(FindingOutcome).optional(),
  /** Only checks made by this method. */
  method: z.string().trim().min(1).max(100).optional(),
  ...paging,
});
export type ListClaimsQuery = z.infer<typeof listClaimsQuerySchema>;
export type ListFindingsQuery = z.infer<typeof listFindingsQuerySchema>;

export const reviewBodySchema = z.object({
  decision: z.enum(ReviewDecision),
  reason: z.string().trim().min(1, 'Give a reason for the decision.').max(2000),
  /** How many decisions the officer had in front of them. */
  expectedReviews: z.number().int().min(0),
  /** Keys of the clashes the officer had in view, as the checks of the file give them. A result that takes part in one is not accepted without it. */
  clashesSeen: z.array(z.string().min(1).max(500)).max(200).optional(),
});

const time = { timeFrom: z.string().nullable(), timeTo: z.string().nullable(), timeZone: z.string().nullable() };
const open = z.record(z.string(), z.unknown());

const runSchema = z.object({
  id: z.string(),
  topic: z.string(),
  version: z.number().nullable(),
  method: z.string(),
  methodVersion: z.string(),
  policyVersion: z.string().nullable(),
  startedById: z.string().nullable(),
  finishedAt: z.string(),
  /** A newer run has taken its place. */
  replaced: z.boolean(),
}).openapi('CheckRun');

const observationSchema = z.object({
  id: z.string(),
  kind: z.string(),
  rawValue: z.string().nullable(),
  normalizedValue: z.string().nullable(),
  unit: z.string().nullable(),
  language: z.string().nullable(),
  ...time,
  evidenceFileId: z.string(),
  documentVersion: z.number(),
  /** Files of one family are one source. Different families are not known to be independent. */
  sourceFamily: z.string(),
  locator: sourceLocatorSchema.nullable(),
  run: runSchema,
}).openapi('Observation');

export const reviewSchema = z.object({
  sequence: z.number(),
  decision: z.enum(ReviewDecision),
  reason: z.string(),
  reviewer: z.object({ id: z.string(), name: z.string() }),
  createdAt: z.string(),
}).openapi('ReviewEvent');
/** A decision that goes against the result counts only once another officer confirms it. */
const decisionSchema = reviewSchema.extend({
  id: z.string(), secondOfficer: z.enum(SECOND_STATES), answer: secondAnswerSchema.nullable(),
  /** Points on which checks did not agree and that the officer had in view when accepting. Left out when there were none. */
  clashesSeen: z.array(z.object({ key: z.string(), question: z.string() })).optional(),
}).openapi('Decision');

const claimSourceSchema = z.object({
  id: z.string(),
  kind: z.string(),
  scope: open,
  normalizedValue: z.string().nullable(),
  unit: z.string().nullable(),
  ...time,
  run: runSchema,
  observations: z.array(observationSchema),
}).openapi('ClaimSource');
/** The last review is the one that counts. */
export const claimSchema = claimSourceSchema.extend({ caseId: z.string(), reviews: z.array(reviewSchema) }).openapi('Claim');

export const findingSchema = z.object({
  id: z.string(),
  caseId: z.string(),
  ruleId: z.string(),
  outcome: z.enum(FindingOutcome),
  scope: open,
  detail: open,
  run: runSchema,
  /** WITH_CORRECTION: the outcome holds only if the officers' corrections below hold. The result as read stands beside it. */
  basis: z.enum(['AS_READ', 'WITH_CORRECTION']),
  corrections: z.array(correctionSchema),
  /** Null for a result as read. */
  correctionState: correctionStateSchema.nullable(),
  /** It rests on a claim or reading that has been replaced since, so it is waiting to be checked again. */
  sourcesReplaced: z.boolean(),
  sourceFamilyCount: z.number(),
  /** The same count with what it rests on. `atMost` because a common origin may be unknown. */
  sourceCount: z.object({
    files: z.number(), atMost: z.number(), independence: z.enum(['ONE_SOURCE', 'NOT_KNOWN']), undecidedCopies: z.number(),
  }),
  /** An FIR takes part in it: what that means, and whether the result still counts. */
  firPart: z.object({ counts: z.boolean(), note: z.string() }).nullable(),
  /** Values that should be the same and are not, each with its place. */
  conflicts: z.array(z.object({
    what: z.string(), values: z.array(z.object({ evidenceFileId: z.string(), text: z.string(), locator: sourceLocatorSchema.nullable() })),
  })),
  /** What a person should do now. */
  nextStep: z.string(),
  sources: z.array(
    // One of the two, never both.
    z.object({ role: z.enum(FindingSourceRole), claim: claimSourceSchema.optional(), observation: observationSchema.optional() }),
  ),
  reviews: z.array(decisionSchema),
  /** Number of the decision that counts now: the newest one that needs no second officer or was confirmed by one. */
  decisionInForce: z.number().nullable(),
  /** What officers hold against this result, oldest first, each with the answer of the check. The result stays as it is. */
  contests: z.array(contestSchema),
  /** What the rule needs to hold. Empty: this result cannot be contested here. */
  requirements: z.array(z.object({ id: z.string(), name: z.string() })),
}).openapi('Finding');

/** A check that broke off, with nothing finished on its topic since. It says nothing about the case. */
export const failedCheckSchema = z.object({
  id: z.string(), topic: z.string(), method: z.string(), methodVersion: z.string(), error: z.string(), finishedAt: z.string(),
  evidenceFileIds: z.array(z.string()),
});

const counted = { total: z.number(), page: z.number(), pageSize: z.number() };
export const claimPageSchema = z.object({ ...counted, claims: z.array(claimSchema) });
export const findingPageSchema = z.object({
  ...counted, findings: z.array(findingSchema), failedChecks: z.array(failedCheckSchema),
});

export type ObservationView = z.infer<typeof observationSchema>;
export type DecisionView = z.infer<typeof decisionSchema>;
export type ClaimView = z.infer<typeof claimSchema>;
export type FindingView = z.infer<typeof findingSchema>;
export type ClaimPage = z.infer<typeof claimPageSchema>;
export type FindingPage = z.infer<typeof findingPageSchema>;
