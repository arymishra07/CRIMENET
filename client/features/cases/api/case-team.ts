import { typedApiClient } from '@/lib/api/client';
import { INLINE_ERRORS } from '@/lib/api/inline-errors';
import { unwrap, type ApiResult } from '@/lib/api/unwrap';

export type TeamRole = 'OWNER' | 'CO_INVESTIGATOR' | 'VIEWER';

export interface Candidate {
  id: string;
  name: string;
  role: string;
}

function checked(result: ApiResult): void {
  if (result.error) throw new Error(result.error.message ?? 'The request failed.');
}

export async function fetchCandidates(caseId: string): Promise<Candidate[]> {
  const result = await typedApiClient.GET('/api/cases/{caseId}/team/candidates', {
    params: { path: { caseId } },
    headers: INLINE_ERRORS,
  });
  return unwrap<Candidate[]>(result as ApiResult, Array.isArray);
}

export async function addOfficer(caseId: string, userId: string, role: TeamRole): Promise<void> {
  checked(
    (await typedApiClient.POST('/api/cases/{caseId}/team', {
      params: { path: { caseId } },
      body: { userId, role },
      headers: INLINE_ERRORS,
    })) as ApiResult,
  );
}

export async function removeOfficer(caseId: string, userId: string): Promise<void> {
  checked(
    (await typedApiClient.DELETE('/api/cases/{caseId}/team/{userId}', {
      params: { path: { caseId, userId } },
      headers: INLINE_ERRORS,
    })) as ApiResult,
  );
}
