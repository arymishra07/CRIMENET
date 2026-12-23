/** One possible identity match, as GET /api/entity-resolution/candidates/{id} returns it. */
import { AppError } from '@/lib/api/error';
import { INLINE_ERRORS_HEADER } from '@/lib/api/inline-errors';
import { askIfCodeNeeded } from '@/lib/api/step-up';

export interface CandidateSide {
  id: string;
  fullName: string | null;
  aliases: string[];
  dateOfBirth: string | null;
  gender: string | null;
  identitySource?: string | null;
  isRedacted?: boolean;
  caseLinks: Array<{ caseId: string }>;
  faceEmbeddings: Array<{ evidenceFileId: string }>;
  ownershipClaims: Array<{
    sourceEvidenceId: string | null;
    phone: { number: string } | null;
    vehicle: { plateNumber: string } | null;
    bankAccount: { accountNumber: string; ifsc: string } | null;
  }>;
}

export type MatchMethod = 'FUZZY' | 'PHONETIC' | 'SECONDARY_SIGNAL' | 'FACE_EMBEDDING';

/** What the score was made of. Matches queued before this was recorded have only the first two. */
export interface MatchExplanation {
  fuzzyScore?: number;
  caseOverlap?: boolean;
  finalScore?: number;
  sharedPhones?: number;
  sharedAccounts?: number;
  sharedVehicles?: number;
  sameDateOfBirth?: boolean | null;
  nearby?: boolean;
  faceSimilarity?: number | null;
}

export interface CandidateDetail {
  id: string;
  matchMethod: MatchMethod | null;
  confidenceScore: number | null;
  /** Null when either side is protected, or nothing was recorded. */
  explanation: MatchExplanation | null;
  sourcePerson: CandidateSide | null;
  candidatePerson: CandidateSide | null;
}

export async function request(url: string, init?: RequestInit) {
  const res = await fetch(url, init);
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    askIfCodeNeeded(body);
    throw new AppError(typeof body?.message === 'string' ? body.message : `Request failed (${res.status})`, res.status);
  }
  return body;
}

export async function fetchCandidate(id: string): Promise<CandidateDetail> {
  const body = await request(`/api/entity-resolution/candidates/${encodeURIComponent(id)}`, {
    headers: { [INLINE_ERRORS_HEADER]: '1' },
  });
  const data = body?.data;
  const whole = (side: unknown) => Array.isArray((side as CandidateSide | null)?.ownershipClaims);
  if (!whole(data?.sourcePerson) || !whole(data?.candidatePerson)) {
    throw new AppError('The server did not send both records', 502);
  }
  return data;
}
