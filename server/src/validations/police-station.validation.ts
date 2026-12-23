import { z } from 'zod';
import { entityId } from './id.js';

// Mirroring the full Prisma PoliceStation model
export const policeStationSchema = z.object({
  id: entityId,
  name: z.string(),
  code: z.string(),
  district: z.string(),
  state: z.string(),
  createdAt: z.date(),
});
export type PoliceStation = z.infer<typeof policeStationSchema>;

// Input schemas for the API
export const createPoliceStationBodySchema = z.object({
  name: z.string().trim().min(1, 'Name is required'),
  code: z.string().trim().min(1, 'Code is required'),
  district: z.string().trim().min(1, 'District is required'),
  state: z.string().trim().min(1, 'State is required'),
});
export type CreatePoliceStationBody = z.infer<typeof createPoliceStationBodySchema>;

export const updatePoliceStationBodySchema = createPoliceStationBodySchema.partial();
export type UpdatePoliceStationBody = z.infer<typeof updatePoliceStationBodySchema>;
