import { z } from 'zod';
import { extendZodWithOpenApi } from '@asteasolutions/zod-to-openapi';
extendZodWithOpenApi(z);

/** Response shape of GET /api/audit/stats (`data` of the AppResponse envelope). */
export const auditStatsSchema = z.object({
  chainIntegrity: z.object({
    latestSeq: z.number(),
    /** null until a check has run since the server started. */
    lastCheck: z
      .object({ status: z.enum(['valid', 'invalid', 'empty']), checkedCount: z.number(), checkedAt: z.string() })
      .nullable(),
  }),
  eventsPerHour: z.array(z.object({ hour: z.string(), count: z.number() })),
  outcomes: z.object({ allowed: z.number(), denied: z.number() }),
  alerts: z.object({
    critical: z.number(),
    high: z.number(),
    medium: z.number(),
    low: z.number(),
  }),
  /** `breakGlass`: emergency grants running now. `tripwiresEnabled`: whether decoys are watched at all. */
  counters: z.object({ tripwireHits: z.number(), tripwiresEnabled: z.boolean(), breakGlass: z.number() }),
  topAccessedCases: z.array(z.object({ caseId: z.string(), title: z.string().optional(), count: z.number() })),
  topActors: z.array(z.object({ userId: z.string(), name: z.string().optional(), role: z.string().optional(), count: z.number() })),
});

export type AuditStats = z.infer<typeof auditStatsSchema>;
