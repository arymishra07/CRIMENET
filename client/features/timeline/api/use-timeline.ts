import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { apiClient } from '@/lib/api/client';
import { INLINE_ERRORS } from '@/lib/api/inline-errors';
import { unwrap, type ApiResult } from '@/lib/api/unwrap';
import type { CaseTimeline, TimelineWindow } from '../types';

/** The events of a case, or of a window of its time. Without a case id nothing is asked for. */
export function useCaseTimeline(caseId: string | undefined, window?: TimelineWindow | null) {
  const query = window ? { from: window.from.toISOString(), to: window.to.toISOString() } : undefined;
  return useQuery({
    queryKey: ['case-timeline', caseId, query?.from ?? null, query?.to ?? null],
    queryFn: async () => {
      const result = (await apiClient.GET('/api/cases/{id}/timeline', {
        params: { path: { id: caseId! }, query },
        headers: INLINE_ERRORS,
      })) as ApiResult;
      return unwrap<CaseTimeline>(result, (timeline) => Array.isArray(timeline.events) && Array.isArray(timeline.cut));
    },
    enabled: Boolean(caseId),
    placeholderData: keepPreviousData,
    retry: false,
  });
}
