import { z } from 'zod';
import { extendZodWithOpenApi } from '@asteasolutions/zod-to-openapi';
extendZodWithOpenApi(z);

/** A section is null when the caller's role has nothing to do with it; it is never filled with guesses. */
export const dashboardSummaryResponseSchema = z.object({
  role: z.string(),
  cases: z
    .object({
      open: z.number(),
      items: z.array(z.object({
        id: z.string(),
        number: z.string(),
        offence: z.string(),
        station: z.string(),
        updatedAt: z.date(),
        /** Evidence files. An FIR, or a file that looks like one, is counted in `firs`. */
        files: z.number(),
        firs: z.number(),
      })),
    })
    .nullable(),
  files: z.object({ processing: z.number(), needsReview: z.number(), failed: z.number() }).nullable(),
  toDecide: z
    .array(z.object({
      id: z.string(),
      requester: z.string(),
      purpose: z.string(),
      caseNumber: z.string(),
      urgency: z.string(),
      dueAt: z.string(),
    }))
    .nullable(),
  myRequests: z
    .array(z.object({ id: z.string(), caseNumber: z.string(), status: z.string(), dueAt: z.date() }))
    .nullable(),
  security: z
    .object({
      openAlerts: z.array(z.object({ severity: z.string(), count: z.number() })),
      tripwireHits: z.number(),
      emergencyAccess: z.number(),
    })
    .nullable(),
  accounts: z.object({ users: z.number(), pendingInvites: z.number(), withTwoStep: z.number() }).nullable(),
  generatedAt: z.date(),
});

export type DashboardSummary = z.infer<typeof dashboardSummaryResponseSchema>;
