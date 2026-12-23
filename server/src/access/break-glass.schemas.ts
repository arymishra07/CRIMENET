import { z } from 'zod';

export const invokeBreakGlassSchema = z.object({
  caseId: z.string().trim().min(1).max(100),
  reason: z.string().trim().min(20).max(1000),
});

export const reviewBreakGlassSchema = z.object({
  verdict: z.enum(['LEGITIMATE', 'QUESTIONABLE', 'ESCALATE']),
  reason: z.string().trim().min(5).max(1000),
});
