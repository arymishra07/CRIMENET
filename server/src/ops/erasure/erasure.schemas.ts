/** What the erasure endpoints take and give. */
import { z } from 'zod';
import '../../openapi/setup.js';
import { ErasureStatus, ErasureStepState } from '../../generated/prisma/client.js';
import { PLACES, type Plan, type Store } from './places.js';

const STORES = ['DATABASE', 'FILES', 'GRAPH', 'VECTORS'] as const satisfies readonly Store[];
const PLANS = ['REMOVE', 'CLEAR', 'STAYS', 'BY_HAND'] as const satisfies readonly Plan[];

export const erasureRequestBody = z.object({ caseId: z.string().trim().min(1), reason: z.string().trim().min(1).max(4000) });
export const closeBody = z.strictObject({ reason: z.string().trim().min(1, 'Say why.').max(4000) });
/** The `fence` of the request as it was shown. An order that repeats an old one is refused. */
const expectedFence = z.number().int().min(0);
export const inventoryBody = z.strictObject({ expectedFence });
export const rehearsalBody = z.strictObject({
  expectedFence,
  /** Simulated stores that are not to answer this time, to rehearse a failure. */
  outage: z.array(z.enum(STORES)).max(STORES.length).default([]),
});
export const finishBody = z.strictObject({ expectedFence, checkedByHand: z.array(z.enum(PLACES.filter(({ plan }) => plan === 'BY_HAND').map(({ id }) => id))) });

const person = z.object({ id: z.string(), name: z.string() });
const approval = z.object({ by: person, at: z.string().nullable() }).nullable();
const counted = z.object({
  /** Would be removed or taken out. */
  goes: z.number(),
  /** Stays because another case uses it. */
  shared: z.number(),
  /** Null: not known. */
  stays: z.number().nullable(),
});

export const erasureSummarySchema = z.object({
  id: z.string(),
  caseId: z.string(),
  state: z.enum(ErasureStatus),
  /** As the case stands now, whatever the state of the request. */
  legalHold: z.boolean(),
  requestedAt: z.string(),
}).openapi('ErasureSummary');

export const erasureViewSchema = erasureSummarySchema.extend({
  execution: z.literal('SUSPENDED'),
  reason: z.string(),
  fence: z.number(),
  requestedBy: person,
  approvals: z.object({ supervisor: approval, administrator: approval }),
  closed: z.object({ by: person, at: z.string(), reason: z.string() }).nullable(),
  /** What the signed-in person may do next. */
  may: z.array(z.enum(['APPROVE', 'REFUSE', 'WITHDRAW', 'INVENTORY', 'REHEARSE', 'FINISH'])),
  inventory: z.object({
    at: z.string(),
    hash: z.string(),
    /** If the data had been removed on the day of the inventory. Null: no period is set. */
    backupsUntil: z.string().nullable(),
  }).nullable(),
  run: z.number(),
  /** The inventory with the progress of the newest rehearsal, in the order an erasure would need. */
  places: z.array(counted.extend({
    place: z.string(),
    store: z.enum([...STORES, 'OUTSIDE']),
    plan: z.enum(PLANS),
    what: z.string(),
    note: z.string().nullable(),
    /** Tables that refuse deletion today and hold this place back. */
    blockedBy: z.array(z.string()),
    progress: z.object({
      state: z.enum(ErasureStepState),
      reported: z.number().nullable(),
      found: z.number().nullable(),
      attempts: z.number(),
      problem: z.string().nullable(),
    }).nullable(),
  })),
}).openapi('ErasureRequest');

/** Ids of the request and of officers, times and counts. Nothing about the case, not even its id. */
export const erasureReceiptSchema = z.strictObject({
  kind: z.literal('REHEARSAL'),
  statement: z.string(),
  requestId: z.string(),
  policyVersion: z.string().nullable(),
  state: z.enum(ErasureStatus),
  requestedBy: z.string(),
  requestedAt: z.string(),
  /** SUPERVISOR: the approval of the station, given by a supervisor or the station head. */
  approvals: z.array(z.strictObject({ as: z.enum(['SUPERVISOR', 'ADMIN']), by: z.string(), at: z.string().nullable() })),
  closed: z.strictObject({ by: z.string(), at: z.string() }).nullable(),
  inventory: z.strictObject({ at: z.string(), sha256: z.string() }).nullable(),
  run: z.number(),
  finished: z.strictObject({ by: z.string(), at: z.string() }).nullable(),
  places: z.array(counted.extend({ place: z.string(), plan: z.enum(PLANS), result: z.enum(ErasureStepState).nullable() })),
  /** Places that would still hold the data. */
  stillHolding: z.strictObject({ backups: z.literal(true), backupsUntil: z.string().nullable(), others: z.array(z.string()) }),
  /** Places where the database refuses removal today. The simulated stores do not refuse. */
  blockedToday: z.array(z.string()),
  /** Places nobody has read a second time. */
  notVerified: z.array(z.string()),
}).openapi('ErasureReceipt');

export type ErasureSummary = z.infer<typeof erasureSummarySchema>;
export type ErasureView = z.infer<typeof erasureViewSchema>;
export type ErasureReceipt = z.infer<typeof erasureReceiptSchema>;
