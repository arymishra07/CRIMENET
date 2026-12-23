/** What the web app sends and gets while a large recording arrives in parts. */
import { z } from 'zod';
import { evidenceSourceTypeSchema } from '../../validations/evidence.validation.js';
import { SCAN_STATES } from '../scan-state.js';
import { collectionBody } from '../times/times.schemas.js';

export const sha256Hex = z.string().regex(/^[0-9a-f]{64}$/, 'A SHA-256 has 64 characters, 0 to 9 and a to f');

export const startUploadBody = z.object({
  fileName: z.string().trim().min(1, 'The file has no name').max(255),
  /** As the browser gives it. What the file is, is found from its content. */
  mimeType: z.string().max(100).default(''),
  sizeBytes: z.number().int().min(1, 'The file is empty'),
  /** Of the whole file, if the sender has worked it out. A difference ends the upload. */
  sha256: sha256Hex.optional(),
  sourceType: evidenceSourceTypeSchema.optional(),
  /** When, by whom and from what it was collected. Put on record together with the file. */
  collection: collectionBody.optional(),
});

export const uploadView = z.object({
  id: z.string(),
  fileName: z.string(),
  sizeBytes: z.number(),
  partBytes: z.number(),
  partCount: z.number(),
  arrivedParts: z.number(),
  /** CHECKING: all bytes are here, and it is not evidence yet. RECORDED: it is. */
  state: z.enum(['RECEIVING', 'CHECKING', 'RECORDED', 'FAILED', 'CANCELLED', 'EXPIRED']),
  problem: z.string().nullable(),
  startedAt: z.string(),
  endsAt: z.string(),
  sentAt: z.string().nullable(),
  /** Only when RECORDED, and never for an account that gets receipts instead. */
  evidence: z.object({
    id: z.string(),
    /** The case already held the same bytes. */
    duplicate: z.boolean(),
    scanState: z.enum(SCAN_STATES),
    locked: z.boolean(),
  }).nullable(),
});
export type UploadView = z.infer<typeof uploadView>;

export const uploadDetail = uploadView.extend({ arrived: z.array(z.object({ number: z.number(), sha256: z.string() })) });
export type UploadDetail = z.infer<typeof uploadDetail>;

export const uploadList = z.object({
  /** A file above this is not taken in one piece. */
  onePieceBytes: z.number(),
  maxBytes: z.number(),
  uploads: z.array(uploadView),
});
