import { typedApiClient } from '@/lib/api/client';
import { INLINE_ERRORS } from '@/lib/api/inline-errors';
import { unwrap, type ApiResult } from '@/lib/api/unwrap';

export interface FaceSuggestion {
  personId: string;
  /** Null for a person nobody has named yet. */
  fullName: string | null;
  similarity: number;
  inThisCase: boolean;
}

export interface CaseFace {
  id: string;
  status: 'PENDING' | 'CONFIRMED' | 'REJECTED';
  evidence: { id: string; originalFileName: string };
  person: { id: string; fullName: string | null } | null;
  comparable: boolean;
  /** False for a supervisor or station head who handed in the photo or decided about this face before. */
  mayConfirm: boolean;
  suggestions: FaceSuggestion[];
}

export const facesKey = (caseId: string) => ['case-faces', caseId] as const;

export const faceImageUrl = (faceId: string) => `/api/faces/${encodeURIComponent(faceId)}/image`;

function checked(result: ApiResult): void {
  if (result.error) throw new Error(result.error.message ?? 'The request failed.');
}

export async function fetchFaces(caseId: string): Promise<CaseFace[]> {
  const result = await typedApiClient.GET('/api/faces/case/{caseId}', {
    params: { path: { caseId } },
    headers: INLINE_ERRORS,
  });
  return unwrap<CaseFace[]>(result as ApiResult, Array.isArray);
}

export async function confirmFace(faceId: string, personId: string): Promise<void> {
  checked(
    (await typedApiClient.POST('/api/faces/{id}/confirm', {
      params: { path: { id: faceId } },
      body: { personId },
      headers: INLINE_ERRORS,
    })) as ApiResult,
  );
}

/** With a person: it is not them. Without: the face is set aside. */
export async function rejectFace(faceId: string, personId?: string): Promise<void> {
  checked(
    (await typedApiClient.POST('/api/faces/{id}/reject', {
      params: { path: { id: faceId } },
      body: { personId },
      headers: INLINE_ERRORS,
    })) as ApiResult,
  );
}
