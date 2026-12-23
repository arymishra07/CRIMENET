import { z } from 'zod';

/** Kinds an officer can write by hand. EXPORT entries are written by the system only. */
export const journalEntryBodySchema = z.object({
  kind: z.enum(['NOTE', 'FINDING', 'DECISION', 'QUERY']),
  summary: z.string().trim().min(1, 'Entry text is required').max(5000, 'Entry text is too long'),
  refs: z.array(z.string().trim().min(1).max(200)).max(20).default([]),
});
export type JournalEntryBody = z.infer<typeof journalEntryBodySchema>;
