import { z } from 'zod';
import { OffenceAct } from '../generated/prisma/client.js';

export const SearchOffenceQuerySchema = z.object({
  query: z.string().optional(),
  act: z.nativeEnum(OffenceAct).optional(),
  category: z.string().optional(),
});
export type SearchOffenceQuery = z.infer<typeof SearchOffenceQuerySchema>;
