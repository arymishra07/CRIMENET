/** What the endpoints for authorised references take and give. */
import { z } from 'zod';
import '../openapi/setup.js';

const fileId = z.string().trim().min(1).max(100);
const line = (what: string) => z.string().trim().min(2, what).max(300);
const field = z.strictObject({
  field: z.string().trim().min(1).max(100),
  /** As it is written in the file. */
  value: z.string().trim().min(1).max(500),
  /** The page it stands on, when known. */
  page: z.number().int().min(1).max(100_000).optional(),
});
const day = z.iso.date().refine((date) => Date.parse(date) <= Date.now() + 86_400_000, 'This day has not come yet.');

export const referenceBodySchema = z.strictObject({
  /** The answer itself, uploaded to the case before. */
  evidenceFileId: fileId,
  agency: line('Name the agency that answered.'),
  authorisedBy: line('Name the officer who authorised the use of this answer, with their office.'),
  authorityReference: line('Give the number or date of the order or letter that authorises it.'),
  receivedHow: line('Say how the answer reached this office.'),
  receivedOn: day,
  /** When the agency gave a fingerprint of the file, the stored file has to match it. */
  statedSha256: z.string().trim().regex(/^[0-9a-f]{64}$/i, 'A SHA-256 has 64 signs, 0 to 9 and a to f.').optional(),
  covers: z.array(field).min(1, 'Name at least one field that the answer covers.').max(50),
});
export const referenceCheckBodySchema = z.strictObject({
  referenceFileId: fileId, subjectFileId: fileId, fields: z.array(field).min(1).max(50),
}).refine((body) => body.referenceFileId !== body.subjectFileId, 'A file cannot be compared with itself.');
export type ReferenceBody = z.infer<typeof referenceBodySchema>;
export type ReferenceCheckBody = z.infer<typeof referenceCheckBodySchema>;

export const referenceSchema = z.object({
  evidenceFileId: z.string(),
  fileName: z.string(),
  sha256: z.string(),
  agency: z.string(),
  authorisedBy: z.string(),
  authorityReference: z.string(),
  receivedHow: z.string(),
  receivedOn: z.string(),
  hashStatedByAgency: z.boolean(),
  recordedBy: z.string(),
  recordedAt: z.string(),
  covers: z.array(z.object({
    field: z.string(), value: z.string(), page: z.number().nullable(),
    /** The value stands in the text of the file. False: an officer typed it. */
    foundInFile: z.boolean(),
  })),
}).openapi('AuthorisedReference');
export type ReferenceView = z.infer<typeof referenceSchema>;
