import { useEffect } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '@/lib/api/client';
import type { components } from '@/lib/api/generated-types';
import { INLINE_ERRORS } from '@/lib/api/inline-errors';
import { unwrap, type ApiResult } from '@/lib/api/unwrap';

export type FileChecks = components['schemas']['FileChecks'];
export type FileCheck = components['schemas']['FileCheck'];
export type CheckClash = components['schemas']['CheckClash'];
export type CheckPlace = FileCheck['place'];

const KEY = 'file-checks';

/** All checks of one file. `accepting`: a result that is about to be accepted, so that the clashes it would bring are among them. */
export function useFileChecks(caseId: string, fileId: string, { accepting, enabled = true }: { accepting?: string; enabled?: boolean } = {}) {
  const queryClient = useQueryClient();
  // Any change on this page can change what a check says, and a refusal can come from something newer.
  useEffect(() => queryClient.getMutationCache().subscribe(({ type, mutation }) => {
    if (type === 'updated' && ['success', 'error'].includes(mutation.state.status)) void queryClient.invalidateQueries({ queryKey: [KEY, caseId] });
  }), [queryClient, caseId]);
  return useQuery({
    queryKey: [KEY, caseId, fileId, accepting],
    queryFn: async () => {
      const result = (await apiClient.GET('/api/cases/{caseId}/evidence/{evidenceFileId}/checks', {
        params: { path: { caseId, evidenceFileId: fileId }, query: accepting ? { accepting } : {} }, headers: INLINE_ERRORS,
      })) as ApiResult;
      return unwrap<FileChecks>(result, (value) => Boolean(value.headline) && Array.isArray(value.clashes) && Array.isArray(value.checks));
    },
    enabled,
    retry: false,
  });
}
