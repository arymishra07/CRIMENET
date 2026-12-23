/** What the export endpoints take and give. */
import { z } from 'zod';
import '../openapi/setup.js';

const evidenceIds = z.array(z.string().min(1)).max(500).optional();
const reason = z.string().trim().min(10, 'Give the reason in a few words, at least 10 letters.').max(2000);

export const exportBodySchema = z.object({
  filters: z.object({ evidenceIds }).optional(),
  /** Needed for a SENSITIVE or RESTRICTED case. */
  reason: reason.optional(),
});
export const exportPreviewBodySchema = z.strictObject({
  evidenceIds,
  /** The files of an export that waits for approval, instead of a choice of files. */
  exportId: z.string().min(1).optional(),
});
export const exportCloseBodySchema = z.strictObject({ reason });
/** For the untouched file. */
export const originalBodySchema = z.strictObject({ reason: z.string().trim().min(10, 'Say in a few words why the original is needed, at least 10 letters.').max(1000) });

const text = z.string().nullable();
export const exportViewSchema = z.object({
  id: z.string(),
  state: z.string(),
  needsApproval: z.boolean(),
  /** Null: every file the case had. */
  files: z.number().nullable(),
  requestedBy: z.string(),
  requestedAt: z.string(),
  reason: text,
  approvedBy: text,
  approvedAt: text,
  closedBy: text,
  closeReason: text,
  problem: text,
  onLedger: z.boolean(),
  mayApprove: z.boolean(),
  mayRefuse: z.boolean(),
  mayWithdraw: z.boolean(),
  /** Null: this officer can download the package now. */
  whyNoDownload: text,
}).openapi('CaseExportView');
export type ExportView = z.infer<typeof exportViewSchema>;

export const exportPreviewSchema = z.object({
  needsApproval: z.boolean(),
  /** Protected people whose names are taken out of everything in the package. */
  hiddenNames: z.number(),
  comparisons: z.object({ count: z.number(), leftOut: z.number(), failedChecks: z.number() }),
  files: z.array(z.object({
    id: z.string(),
    name: z.string(),
    /** What to call it when it is an FIR or looks like one. Null: evidence. */
    fir: text,
    path: text,
    leftOut: text,
    pagesLeftOut: z.array(z.object({ page: z.number(), reason: z.string() })),
    notCarriedOver: z.array(z.string()),
    /** How the redacted copy begins. */
    start: text,
  })),
}).openapi('CaseExportPreview');
export type ExportPreview = z.infer<typeof exportPreviewSchema>;
