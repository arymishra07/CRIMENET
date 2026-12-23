/** What an account that may only hand files in is shown. */
import { z } from 'zod';
import '../openapi/setup.js';
import { SCAN_STATES } from '../evidence/scan-state.js';

/** All an UPLOADER is told about a file. No id: there is nothing they could open with it. */
export const uploadReceiptSchema = z.strictObject({
  fileName: z.string(),
  caseNumber: z.string(),
  receivedAt: z.string(),
  sizeBytes: z.number(),
  sha256: z.string(),
  scanState: z.enum(SCAN_STATES),
}).openapi('UploadReceipt');

export const uploadCaseSchema = z.strictObject({ id: z.string(), caseNumber: z.string() }).openapi('UploadCase');

export type UploadReceiptView = z.infer<typeof uploadReceiptSchema>;
export type UploadCase = z.infer<typeof uploadCaseSchema>;
