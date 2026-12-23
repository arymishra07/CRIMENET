import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '@/lib/api/client';
import type { components } from '@/lib/api/generated-types';
import { INLINE_ERRORS } from '@/lib/api/inline-errors';
import { unwrap, type ApiResult } from '@/lib/api/unwrap';

type SourceLinks = components['schemas']['SourceLinks'];
export type SourceLink = components['schemas']['SourceLink'];
export type LinkKind = SourceLink['kind'];
export type Decision = 'ACCEPTED' | 'DISMISSED';

const keyOf = (caseId: string) => ['source-links', caseId];

export function useSourceLinks(caseId: string) {
  return useQuery({
    queryKey: keyOf(caseId),
    queryFn: async () => {
      const result = (await apiClient.GET('/api/cases/{caseId}/source-links', { params: { path: { caseId } }, headers: INLINE_ERRORS })) as ApiResult;
      return unwrap<SourceLinks>(result, (value) => Array.isArray(value.links) && Array.isArray(value.notCompared));
    },
    retry: false,
  });
}

/** A decision changes how many sources a result rests on, and what the case graph shows. */
function useRefresh(caseId: string) {
  const client = useQueryClient();
  return () => Promise.all([keyOf(caseId), ['amount-checks', caseId], ['graph', caseId, 'chart']].map((queryKey) => client.invalidateQueries({ queryKey })));
}

export function useDecideLink(caseId: string) {
  return useMutation({
    mutationFn: async ({ link, decision, reason }: { link: SourceLink; decision: Decision; reason: string }) => {
      const result = (await apiClient.POST('/api/cases/{caseId}/source-links/{id}/reviews', {
        params: { path: { caseId, id: link.id } }, body: { decision, reason, expectedReviews: link.reviews.length }, headers: INLINE_ERRORS,
      })) as ApiResult;
      return unwrap<{ id: string }>(result, (value) => typeof value.id === 'string');
    },
    // Also after a refusal: somebody else may have decided, and that has to be read first.
    onSettled: useRefresh(caseId),
  });
}

export function useAddLink(caseId: string) {
  return useMutation({
    mutationFn: async (body: { fromFileId: string; toFileId: string; kind: LinkKind; reason: string }) => {
      const result = (await apiClient.POST('/api/cases/{caseId}/source-links', { params: { path: { caseId } }, body, headers: INLINE_ERRORS })) as ApiResult;
      return unwrap<{ id: string }>(result, (value) => typeof value.id === 'string');
    },
    onSuccess: useRefresh(caseId),
  });
}
