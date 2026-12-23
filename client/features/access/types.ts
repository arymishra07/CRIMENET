import type { WriteProposal } from '@/features/agent-chat/types';

import type { components } from '@/lib/api/generated-types';

export type AccessRequest = components['schemas']['AccessRequestView'];
export type AccessFile = AccessRequest['items'][number];
export type AccessGrant = components['schemas']['AccessGrantView'];
export type Decision = 'APPROVED' | 'APPROVED_AS_VIEW' | 'DENIED' | 'INFO_REQUESTED';
export type Verdict = 'LEGITIMATE' | 'QUESTIONABLE' | 'ESCALATE';

/** An emergency access record, as `GET /api/access/break-glass` returns it. */
export interface EmergencyRecord {
  id: string;
  reason: string;
  createdAt: string;
  expiresAt: string;
  reviewedAt: string | null;
  reviewVerdict: Verdict | null;
  overdue: boolean;
  officer: { name: string; stationName: string | null };
  case: { firNumber: string; firYear: number; classification: 'ROUTINE' | 'SENSITIVE' | 'RESTRICTED' };
}

/** A graph change proposed from a case chat, waiting for a decision. */
export interface GraphChange {
  threadId: string;
  caseId: string;
  firNumber: string | null;
  /** False for a change this officer asked for. They can still take it back. */
  mayApprove: boolean;
  requestedBy: string;
  requestedAt: string;
  proposal: WriteProposal;
  resolvedNames: Record<string, string>;
  reasoning: string;
}
