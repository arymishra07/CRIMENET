import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '@/lib/api/client';
import { AppError } from '@/lib/api/error';
import { INLINE_ERRORS } from '@/lib/api/inline-errors';
import type { PeoplePage, PersonProfile } from './types';

export interface PeopleQuery {
  q?: string;
  status?: 'IDENTIFIED' | 'UNIDENTIFIED';
  page: number;
}

interface ApiResult {
  data?: { data?: unknown };
  error?: { message?: string };
  response?: { status?: number };
}

/** A refusal or an unexpected shape is an error, never an empty result. */
function unwrap<T>(result: ApiResult, isValid: (value: T) => boolean): T {
  const status = result.response?.status ?? 0;
  if (result.error) throw new AppError(result.error.message ?? 'The request failed.', status);
  const value = result.data?.data as T | undefined;
  if (!value || !isValid(value)) throw new AppError('The server sent an unexpected response.', status);
  return value;
}

export function usePeople(query: PeopleQuery) {
  return useQuery({
    queryKey: ['people', 'list', query],
    queryFn: async () => {
      const result = (await apiClient.GET('/api/people', {
        params: { query },
        headers: INLINE_ERRORS,
      })) as ApiResult;
      return unwrap<PeoplePage>(result, (page) => Array.isArray(page.people));
    },
    retry: false,
  });
}

export function usePersonProfile(id: string) {
  return useQuery({
    queryKey: ['people', 'detail', id],
    queryFn: async () => {
      const result = (await apiClient.GET('/api/people/{id}', {
        params: { path: { id } },
        headers: INLINE_ERRORS,
      })) as ApiResult;
      return unwrap<PersonProfile>(result, (p) => Array.isArray(p.cases) && Boolean(p.assets));
    },
    retry: false,
  });
}

/** Puts both records back as they were before the merge. */
export function useUndoMerge() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ mergeId, reason }: { mergeId: string; reason: string }) => {
      const result = (await apiClient.POST('/api/entity-resolution/merges/{id}/undo', {
        params: { path: { id: mergeId } },
        body: { reason },
        headers: INLINE_ERRORS,
      })) as ApiResult;
      if (result.error) {
        throw new AppError(result.error.message ?? 'The merge could not be undone.', result.response?.status ?? 0);
      }
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['people'] }),
  });
}
