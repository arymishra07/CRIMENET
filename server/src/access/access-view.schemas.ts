/**
 * Response shapes for the approvals screens. Every field is backed by a column
 * (or, for `requiresTwoApprovers`, computed by the approver policy).
 * Used both as TS types and for the OpenAPI spec.
 */
import { z } from 'zod';
import { AccessItemDecisionEnum, AccessLevelEnum, PurposeCodeEnum, UrgencyEnum } from './access.schemas.js';

const classification = z.enum(['ROUTINE', 'SENSITIVE', 'RESTRICTED']);
const requestStatus = z.enum([
  'PENDING', 'IN_REVIEW', 'APPROVED', 'PARTIALLY_APPROVED', 'DENIED', 'WITHDRAWN', 'EXPIRED',
]);
const itemStatus = z.enum(['PENDING', 'APPROVED', 'APPROVED_AS_VIEW', 'DENIED', 'INFO_REQUESTED']);
const caseRef = z.object({ id: z.string(), firNumber: z.string(), firYear: z.number().int() });

export const accessRequestItemViewSchema = z.object({
  id: z.string(),
  evidenceFileId: z.string(),
  originalFileName: z.string(),
  mimeType: z.string().nullable(),
  sizeBytes: z.number().nullable(),
  classification: classification.nullable(),
  originatingCase: caseRef.nullable(),
  requestedLevel: AccessLevelEnum,
  status: itemStatus,
  decisionReason: z.string().nullable(),
  decidedAt: z.string().nullable(),
  decidedByName: z.string().nullable(),
  /** Only evaluated for the inbox; null elsewhere. */
  requiresTwoApprovers: z.boolean().nullable(),
  approvedBy: z.array(z.string()),
  /** Two approvals are needed and fewer than two people can give one. */
  needsAnotherApprover: z.boolean(),
  /** True when the caller may decide this file now. */
  canDecide: z.boolean(),
});

export const accessDecisionViewSchema = z.object({
  id: z.string(),
  approverName: z.string(),
  decision: AccessItemDecisionEnum.nullable(),
  decidedAt: z.string().nullable(),
  note: z.string().nullable(),
});

export const accessRequestViewSchema = z.object({
  id: z.string(),
  purposeCode: PurposeCodeEnum,
  justification: z.string(),
  urgency: UrgencyEnum,
  status: requestStatus,
  requestedAt: z.string(),
  slaDueAt: z.string(),
  /** Only evaluated for the inbox; null elsewhere. */
  requiresTwoApprovers: z.boolean().nullable(),
  requester: z.object({
    id: z.string(),
    name: z.string(),
    role: z.string().nullable(),
    stationName: z.string().nullable(),
  }),
  linkedCase: caseRef.extend({ offenseType: z.string(), classification }),
  items: z.array(accessRequestItemViewSchema),
  decisions: z.array(accessDecisionViewSchema),
});

export const accessGrantViewSchema = z.object({
  id: z.string(),
  level: AccessLevelEnum,
  expiresAt: z.string(),
  maxViews: z.number().int(),
  viewCount: z.number().int(),
  maxDownloads: z.number().int(),
  downloadCount: z.number().int(),
  watermarkProfile: z.string().nullable(),
  holder: z.object({ id: z.string(), name: z.string(), stationName: z.string().nullable() }),
  evidenceFileId: z.string().nullable(),
  fileName: z.string().nullable(),
  originatingCase: caseRef.nullable(),
});

export type AccessRequestView = z.infer<typeof accessRequestViewSchema>;
export type AccessGrantView = z.infer<typeof accessGrantViewSchema>;

/** What may be said about a file in a case the officer cannot open. No names, numbers or text. */
export const blindHitSchema = z.object({
  evidenceFileId: z.string(),
  exists: z.literal(true),
  originatingStationId: z.string(),
  originatingStationName: z.string(),
  offenceCategory: z.string(),
  yearRange: z.object({ from: z.number(), to: z.number() }),
  requestAccessAction: z.string(),
  dutyDeskContact: z.string().nullable(),
});
