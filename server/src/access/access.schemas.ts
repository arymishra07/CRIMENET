/**
 * X1 Need-to-Know Engine — Zod schemas.
 * All request/response body shapes live here.
 */
import { z } from 'zod';
import { entityId } from '../validations/id.js';

// Evidence ids are UUIDs and account ids come from Better Auth, so neither is a cuid.
const recordId = z.string().trim().min(1).max(64);

export const PurposeCodeEnum = z.enum([
  'ACTIVE_INVESTIGATION',
  'INTELLIGENCE_GATHERING',
  'COURT_PROCEEDINGS',
  'INTER_AGENCY_SHARING',
  'SUPERVISORY_REVIEW',
  'AUDIT',
]);

export const UrgencyEnum = z.enum(['ROUTINE', 'URGENT']);
export const AccessLevelEnum = z.enum(['VIEW', 'DOWNLOAD']);
export const AccessItemDecisionEnum = z.enum(['APPROVED', 'APPROVED_AS_VIEW', 'DENIED', 'INFO_REQUESTED']);

export const createInquirySchema = z.object({
  reason: z.string().min(10).max(500),
  supervisorId: recordId.optional(),
  daysValid: z.number().int().min(1).max(7).default(3),
});

export const crossScopeSearchSchema = z.object({
  // Shorter words would match almost every file and turn the search into a listing.
  query: z.string().trim().min(4).max(500),
  purposeCode: PurposeCodeEnum,
  linkedCaseId: entityId,  // requester's own assigned case
  inquiryId: entityId.optional(), // optional PI session
});

export const requestItemSchema = z.object({
  evidenceFileId: recordId,
  requestedLevel: AccessLevelEnum,
});

export const createAccessRequestSchema = z.object({
  linkedCaseId: entityId,
  purposeCode: PurposeCodeEnum,
  justification: z.string().min(20).max(2000),
  urgency: UrgencyEnum.default('ROUTINE'),
  items: z.array(requestItemSchema).min(1).max(20),
});

export const decideItemSchema = z.object({
  decision: AccessItemDecisionEnum,
  reason: z.string().max(1000).optional(),
});

export const listBoxSchema = z.enum(['mine', 'inbox', 'audit']);

export const revokeGrantSchema = z.object({
  reason: z.string().max(1000).optional(),
});
