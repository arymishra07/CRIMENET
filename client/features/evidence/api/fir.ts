import { useEffect, useRef } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '@/lib/api/client';
import type { paths } from '@/lib/api/generated-types';
import { INLINE_ERRORS } from '@/lib/api/inline-errors';
import { unwrap, type ApiResult } from '@/lib/api/unwrap';
import type { TextCheck } from './text-check';

export type FirOfCase = paths['/api/cases/{caseId}/fir']['get']['responses'][200]['content']['application/json']['data'];
export type FirAnswer = NonNullable<paths['/api/cases/{caseId}/fir/answers']['post']['requestBody']>['content']['application/json'];
type Answered = paths['/api/fir-intakes/{id}']['get']['responses'][200]['content']['application/json']['data'];
/** An FIR that is on record and waits for its case. Its id becomes the id of the evidence file. */
export type WaitingFir = Omit<Answered, 'textCheck'> & { textCheck: TextCheck | null };

const isFir = (value: FirOfCase) => Array.isArray(value.others) && Array.isArray(value.choices);
const isWaiting = (value: WaitingFir) => typeof value.id === 'string' && typeof value.readState === 'string';

/** Below the key of the case's files, so that an upload brings it up to date too. */
const keyOf = (caseId: string) => ['evidence', caseId, 'fir'];

/** `questions` names the files in the list that an officer is asked about. When it changes, this is read again. */
export function useFirOfCase(caseId: string, questions = '') {
  const query = useQuery({
    queryKey: keyOf(caseId),
    queryFn: async () => {
      const result = await apiClient.GET('/api/cases/{caseId}/fir', { params: { path: { caseId } }, headers: INLINE_ERRORS });
      return unwrap<FirOfCase>(result as ApiResult, isFir);
    },
    retry: false,
  });
  const { refetch } = query;
  const seen = useRef(questions);
  useEffect(() => {
    if (seen.current === questions) return;
    seen.current = questions;
    void refetch();
  }, [questions, refetch]);
  return query;
}

/** Also after a refusal everything is read again: another officer may have answered in the meantime. */
export function useAnswerFir(caseId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body: FirAnswer) => {
      const result = await apiClient.POST('/api/cases/{caseId}/fir/answers', { params: { path: { caseId } }, body, headers: INLINE_ERRORS });
      return unwrap<FirOfCase>(result as ApiResult, isFir);
    },
    onSettled: (_fir, _error, { evidenceFileId }) => Promise.all(
      [['evidence', caseId], ['evidence-file', evidenceFileId], ['amount-checks', caseId], ['source-links', caseId], ['cases', 'overview', caseId], ['graph', caseId, 'chart']]
        .map((queryKey) => queryClient.invalidateQueries({ queryKey })),
    ),
  });
}

export function useChooseFir(caseId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body: { evidenceFileId: string; reason: string }) => {
      const result = await apiClient.POST('/api/cases/{caseId}/fir', { params: { path: { caseId } }, body, headers: INLINE_ERRORS });
      return unwrap<FirOfCase>(result as ApiResult, isFir);
    },
    onSuccess: (fir) => queryClient.setQueryData(keyOf(caseId), fir),
  });
}

export function useWaitingFirs() {
  return useQuery({
    queryKey: ['fir-waiting'],
    queryFn: async () => {
      const result = await apiClient.GET('/api/fir-intakes', { headers: INLINE_ERRORS });
      return unwrap<{ items: WaitingFir[] }>(result as ApiResult, (value) => Array.isArray(value.items)).items;
    },
    retry: false,
  });
}

export function useWaitingFir(id: string) {
  return useQuery({
    queryKey: ['fir-waiting', id],
    queryFn: async () => {
      const result = await apiClient.GET('/api/fir-intakes/{id}', { params: { path: { id } }, headers: INLINE_ERRORS });
      return unwrap<WaitingFir>(result as ApiResult, isWaiting);
    },
    retry: false,
    refetchInterval: ({ state }) => (state.data?.readState === 'WAITING' ? 2000 : false),
  });
}

export function useGiveFir() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (file: File) => {
      const result = await apiClient.POST('/api/fir-intakes', {
        body: { file: file as unknown as string },
        bodySerializer: () => {
          const form = new FormData();
          form.append('file', file);
          return form;
        },
        headers: INLINE_ERRORS,
      });
      return unwrap<WaitingFir>(result as ApiResult, isWaiting);
    },
    onSuccess: (fir) => queryClient.setQueryData(['fir-waiting', fir.id], fir),
  });
}

export function useTakeBackFir() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const result = await apiClient.DELETE('/api/fir-intakes/{id}', { params: { path: { id } }, headers: INLINE_ERRORS });
      return unwrap<{ id: string }>(result as ApiResult, (value) => Boolean(value.id));
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['fir-waiting'], exact: true }),
  });
}
