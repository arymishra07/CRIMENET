import { z } from 'zod';

export const listPeopleQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  status: z.enum(['IDENTIFIED', 'UNIDENTIFIED']).optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

export type ListPeopleQuery = z.infer<typeof listPeopleQuerySchema>;

export const personParamsSchema = z.object({ id: z.string().min(1).max(64) });
