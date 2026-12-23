/**
 * Evidence validation schemas.
 *
 * All Zod schemas for the /api/evidence routes live here.
 * Controllers import schemas and call `.parse()` directly — ZodError is thrown
 * on invalid input and caught by the global error handler (no try/catch needed).
 */

import { z } from 'zod';

// ---------------------------------------------------------------------------
// Shared enum schemas (mirror Prisma's EvidenceSourceType)
// ---------------------------------------------------------------------------

/**
 * All valid source types for an evidence file.
 * Mirrors the `EvidenceSourceType` Prisma enum so we validate at the HTTP
 * boundary before the value ever reaches the DB layer.
 */
export const evidenceSourceTypeSchema = z.enum([
  'FIR',
  'CDR',
  'BANK_STATEMENT',
  'SURVEILLANCE',
  'SOCIAL_MEDIA',
  'CRIMINAL_DB',
  'PHOTO',
]);

// ---------------------------------------------------------------------------
// Upload evidence
// ---------------------------------------------------------------------------

/**
 * Body schema for `POST /api/evidence/upload`.
 * The file itself is validated by multer before this schema runs.
 */
export const uploadEvidenceBodySchema = z.object({
  caseId: z
    .string({ error: 'caseId is required' })
    .trim()
    .min(1, 'caseId cannot be empty'),
  sourceType: evidenceSourceTypeSchema,
});

// ---------------------------------------------------------------------------
// Inferred TypeScript types — import these in controllers instead of
// repeating the shape manually.
// ---------------------------------------------------------------------------

export type UploadEvidenceBody = z.infer<typeof uploadEvidenceBodySchema>;
export type EvidenceSourceTypeValue = z.infer<typeof evidenceSourceTypeSchema>;
