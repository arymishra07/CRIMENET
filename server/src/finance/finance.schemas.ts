/** What the financial comparison endpoints take. A comparison answers with the finding it made. */
import { z } from 'zod';
import '../openapi/setup.js';
import { AUTHORITY_STATES } from './invoice-total.rule.js';

const fileId = z.string().trim().min(1).max(100);

export const comparisonBodySchema = z.discriminatedUnion('check', [
  z.strictObject({
    check: z.literal('INVOICE_TOTAL'),
    invoiceFileId: fileId,
    /** The supplier's reply, or another paper such as a payment. */
    sourceFileId: fileId,
    /** Left out, both papers have to state the same rule. */
    rounding: z.enum(['EXACT', 'WHOLE_RUPEE']).optional(),
  }),
  z.strictObject({ check: z.literal('STATEMENT_BALANCE'), fileIds: z.array(fileId).min(1).max(12) }),
]).refine((body) => body.check !== 'INVOICE_TOTAL' || body.invoiceFileId !== body.sourceFileId, 'A file cannot be compared with itself.');

export const authorityBodySchema = z.strictObject({
  state: z.enum(AUTHORITY_STATES),
  how: z.string().trim().min(10, 'Say how it was checked who sent this.').max(2000),
});

export const authoritySchema = z.object({
  claimId: z.string(), state: z.enum(AUTHORITY_STATES), method: z.string(), recordedBy: z.string(), recordedAt: z.string(),
}).openapi('SourceAuthority');
