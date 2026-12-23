/**
 * The reply shape, kept apart from the request schemas: the API description registers it, and a
 * schema created before the description set-up has run cannot be registered.
 */
import { z } from 'zod';

export const breakGlassViewSchema = z.object({
  id: z.string(),
  reason: z.string(),
  createdAt: z.string(),
  expiresAt: z.string(),
  reviewedAt: z.string().nullable(),
  reviewVerdict: z.enum(['LEGITIMATE', 'QUESTIONABLE', 'ESCALATE']).nullable(),
  overdue: z.boolean(),
  officer: z.object({ name: z.string(), stationName: z.string().nullable() }),
  case: z.object({
    firNumber: z.string(),
    firYear: z.number(),
    classification: z.enum(['ROUTINE', 'SENSITIVE', 'RESTRICTED']),
  }),
});
