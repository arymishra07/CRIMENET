export type ActorType = 'USER' | 'SYSTEM' | 'SERVICE';

export type Outcome = 'SUCCESS' | 'DENIED' | 'ERROR';

export type AuditAction =
  | 'READ'
  | 'WRITE'
  | 'ERASE'
  | 'FACE_MATCH_QUERY'
  | 'FACE_MATCH_CONFIRM'
  | 'FACE_MATCH_REJECT'
  | 'CASE_EXPORT'
  | 'GRAPH_QUERY'
  | 'NL_QUERY'
  | 'LOGIN'
  | 'LOGOUT'
  | 'LOGIN_FAILED'
  | 'WARRANT_ESCALATION'
  | 'GRAPH_WRITE'
  | 'BREAK_GLASS'
  | 'INVITE_CREATE'
  | 'INVITE_REVOKE'
  | 'INVITE_RESEND'
  | 'MFA_VERIFY'
  | 'MFA_FAILED'
  | 'CASE_CREATE'
  | 'CASE_UPDATE'
  | 'CASE_DELETE'
  | 'EVIDENCE_UPLOAD'
  | 'EVIDENCE_DOWNLOAD'
  | 'EVIDENCE_VIEW'
  | 'EVIDENCE_VERIFY'
  | 'EVIDENCE_DELETE'
  | 'FACE_SEARCH'
  | 'ER_MERGE'
  | 'ER_SPLIT'
  | 'RAG_QUERY'
  | 'SEARCH'
  | 'EXPORT'
  | 'WARRANT_APPROVE'
  | 'WARRANT_REJECT'
  | 'USER_CREATE'
  | 'USER_UPDATE'
  | 'USER_BAN'
  | 'PERMISSION_DENIED'
  | 'SYSTEM_TASK'
  | 'CDR_QUERY'
  | 'TOWER_DUMP'
  | 'UNMASK_PERSON'
  | 'MONEY_TRAIL_QUERY'
  | 'OFFENCE_LINK'
  | 'ACCESS_REQUESTED'
  | 'ACCESS_DECIDED'
  | 'ACCESS_GRANT_USED'
  | 'ACCESS_GRANT_REVOKED'
  | 'CROSS_SCOPE_SEARCH'
  | 'PRELIMINARY_INQUIRY'
  | 'ACCESS_BREAK_GLASS'
  | 'VIEWER_TOKEN_ISSUED'
  | 'EVIDENCE_VIEW_TILE'
  | 'WATERMARK_EMBED'
  | 'DOWNLOAD_RECEIPT'
  | 'DOWNLOAD_BUDGET_EXCEEDED'
  | 'TRIPWIRE_HIT'
  | 'NETWORK_FENCE_DENIED'
  | 'VOLUME_ALERT'
  | 'TRIPWIRE_CREATE'
  | 'TRIPWIRE_ROTATE'
  | string;

export interface AuditLogUser {
  id: string;
  name?: string | null;
  email?: string | null;
}

export interface AuditLogEntry {
  id: string;
  seq: number | string;
  actorType: ActorType;
  userId?: string | null;
  user?: AuditLogUser | null;
  action: AuditAction;
  outcome: Outcome;
  requestId: string;
  sessionId?: string | null;
  userAgent?: string | null;
  caseId?: string | null;
  purpose?: string | null;
  resourceType: string;
  resourceId?: string | null;
  metadata?: Record<string, any> | null;
  before?: Record<string, any> | null;
  after?: Record<string, any> | null;
  ipAddress?: string | null;
  prevHash?: string | null;
  entryHash: string;
  createdAt: string;
}

export interface AuditFilterState {
  actor: string;
  action: string;
  outcome: string;
  caseId: string;
  resource: string;
  timeRange: string;
  startDate?: string;
  endDate?: string;
  ip: string;
  search: string;
}
