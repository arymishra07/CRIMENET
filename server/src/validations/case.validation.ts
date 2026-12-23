import { z } from 'zod';
import { entityId } from './id.js';

// Mirroring the Prisma CaseStatus enum
export const caseStatusSchema = z.enum([
  'OPEN',
  'UNDER_INVESTIGATION',
  'CLOSED',
  'ARCHIVED',
]);
export type CaseStatus = z.infer<typeof caseStatusSchema>;

// Mirroring the full Prisma Case model
export const caseSchema = z.object({
  id: entityId,
  firNumber: z.string(),
  policeStationId: entityId,
  offenseType: z.string(),
  narrative: z.string(),
  status: caseStatusSchema,
  latitude: z.number().nullable(),
  longitude: z.number().nullable(),
  createdAt: z.date(),
  updatedAt: z.date(),
});
export type Case = z.infer<typeof caseSchema>;

// Base input schema for the API without defaults
export const baseCaseBodySchema = z.object({
  firNumber: z.string().trim().min(1, 'FIR number is required'),
  firYear: z.number().int().min(1900).max(2100),
  policeStationId: entityId,
  offenseType: z.string().trim().min(1, 'Offense type is required'),
  narrative: z.string().trim().min(1, 'Narrative is required').max(200000, 'Narrative too long'),
  status: caseStatusSchema,
  latitude: z.number().min(-90).max(90).nullable(),
  longitude: z.number().min(-180).max(180).nullable(),
  occurredAt: z.coerce.date(),
  registeredAt: z.coerce.date(),
});

/** What an officer reads back from the file before a case is registered with values read out of it. */
export const READ_BACK_FIELDS = ['firNumber', 'firYear', 'policeStationId', 'occurredAt', 'registeredAt', 'offenceSectionIds', 'narrative'] as const;

export const createCaseBodySchema = baseCaseBodySchema.extend({
  // Seeded station ids are not cuids; the handler checks the station exists.
  policeStationId: z.string().trim().min(1, 'Police station is required').max(100),
  classification: z.enum(['ROUTINE', 'SENSITIVE', 'RESTRICTED']).optional(),
  offenceSectionIds: z.array(z.string().min(1).max(100)).max(30).optional(),
  // Present when the form was filled in from a police report on file.
  readBack: z.object({
    evidenceFileId: z.string().min(1).max(100),
    confirmed: z.array(z.enum(READ_BACK_FIELDS)).max(READ_BACK_FIELDS.length)
      .refine((names) => READ_BACK_FIELDS.every((name) => names.includes(name)), 'Every value has to be read back and confirmed'),
  }).optional(),
  // The FIR that was given first, on the new-case screen. It becomes the FIR of this case.
  fir: z.object({ intakeId: z.string().min(1).max(100), filledInByHand: z.boolean().default(false) }).optional(),
  status: caseStatusSchema.exclude(['ARCHIVED']).optional().default('OPEN'),
  latitude: baseCaseBodySchema.shape.latitude.optional(),
  longitude: baseCaseBodySchema.shape.longitude.optional(),
});
export type CreateCaseBody = z.infer<typeof createCaseBodySchema>;

export const updateCaseBodySchema = baseCaseBodySchema.partial().extend({
  // All sections of the case, the main one first. Left out: they stay as they are.
  offenceSectionIds: z.array(z.string().min(1).max(100)).max(30).optional(),
});
export type UpdateCaseBody = z.infer<typeof updateCaseBodySchema>;

/**
 * Archiving has its own action, with its own permission, a reason and the legal-hold check, so an
 * ordinary edit may neither archive a case nor change one that is archived.
 */
export function refusedEdit(current: CaseStatus, requested: CaseStatus | undefined): 'archived' | 'archive-by-edit' | null {
  if (current === 'ARCHIVED') return 'archived';
  return requested === 'ARCHIVED' ? 'archive-by-edit' : null;
}
