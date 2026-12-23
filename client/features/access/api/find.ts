import { typedApiClient } from '@/lib/api/client';
import { INLINE_ERRORS } from '@/lib/api/inline-errors';
import { unwrap, type ApiResult } from '@/lib/api/unwrap';
import type { components } from '@/lib/api/generated-types';

export type BlindHit = components['schemas']['BlindHit'];
export type Purpose =
  | 'ACTIVE_INVESTIGATION'
  | 'INTELLIGENCE_GATHERING'
  | 'COURT_PROCEEDINGS'
  | 'INTER_AGENCY_SHARING'
  | 'SUPERVISORY_REVIEW'
  | 'AUDIT';

export interface SearchInput {
  query: string;
  purposeCode: Purpose;
  linkedCaseId: string;
}

export interface FileRequest {
  linkedCaseId: string;
  purposeCode: Purpose;
  justification: string;
  urgency: 'ROUTINE' | 'URGENT';
  items: { evidenceFileId: string; requestedLevel: 'VIEW' | 'DOWNLOAD' }[];
}

export async function searchOtherCases(body: SearchInput) {
  const result = await typedApiClient.POST('/api/search/cross-scope', { body, headers: INLINE_ERRORS });
  return unwrap<{ hits: BlindHit[]; budgetRemaining: number }>(result as ApiResult, (value) =>
    Array.isArray(value.hits),
  );
}

export async function requestFile(body: FileRequest): Promise<void> {
  const result = (await typedApiClient.POST('/api/access-requests', { body, headers: INLINE_ERRORS })) as ApiResult;
  if (result.error) throw new Error(result.error.message ?? 'The request could not be sent.');
}
