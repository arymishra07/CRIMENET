import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '@/lib/api/client';
import type { components, paths } from '@/lib/api/generated-types';
import { INLINE_ERRORS } from '@/lib/api/inline-errors';
import { unwrap, type ApiResult } from '@/lib/api/unwrap';

export type ErasureSummary = components['schemas']['ErasureSummary'];
export type ErasureRequest = components['schemas']['ErasureRequest'];
export type ErasurePlace = ErasureRequest['places'][number];
type Receipt = components['schemas']['ErasureReceipt'];
type Body<Path extends keyof paths> = paths[Path] extends { post: { requestBody?: { content: { 'application/json': infer Sent } } } } ? Sent : never;
type HandPlace = Body<'/api/erasure/{id}/finish'>['checkedByHand'][number];

/** One step of a request. The number of the request as it was shown goes along, so an old screen cannot order anything. */
export type ErasureStep =
  | { step: 'approve' }
  | { step: 'refuse' | 'withdraw'; reason: string }
  | { step: 'inventory' }
  | { step: 'rehearse'; outage: Array<'DATABASE' | 'FILES' | 'GRAPH' | 'VECTORS'> }
  | { step: 'finish'; checkedByHand: string[] };

const LIST = ['erasure'];
const isRequest = (value: { id: unknown }) => typeof value.id === 'string';

export function useErasureRequests() {
  return useQuery({
    queryKey: LIST,
    queryFn: async () => unwrap<ErasureSummary[]>((await apiClient.GET('/api/erasure', { headers: INLINE_ERRORS })) as ApiResult, Array.isArray),
    retry: false,
  });
}

export function useErasureRequest(id: string) {
  return useQuery({
    queryKey: [...LIST, id],
    queryFn: async () =>
      unwrap<ErasureRequest>((await apiClient.GET('/api/erasure/{id}', { params: { path: { id } }, headers: INLINE_ERRORS })) as ApiResult, (value) => isRequest(value) && Array.isArray(value.places)),
    retry: false,
    // Somebody else's rehearsal may be running.
    refetchInterval: ({ state }) => (state.data?.state === 'REHEARSING' ? 5_000 : false),
  });
}

export function useAskForErasure() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (body: { caseId: string; reason: string }) =>
      unwrap<{ id: string }>((await apiClient.POST('/api/erasure/request', { body, headers: INLINE_ERRORS })) as ApiResult, isRequest),
    onSuccess: () => client.invalidateQueries({ queryKey: LIST }),
  });
}

export function useErasureStep({ id, fence: expectedFence }: ErasureRequest) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (order: ErasureStep) => {
      const options = { params: { path: { id } }, headers: INLINE_ERRORS };
      const send = () => {
        switch (order.step) {
          case 'approve': return apiClient.POST('/api/erasure/{id}/approve', options);
          case 'refuse': return apiClient.POST('/api/erasure/{id}/refuse', { ...options, body: { reason: order.reason } });
          case 'withdraw': return apiClient.POST('/api/erasure/{id}/withdraw', { ...options, body: { reason: order.reason } });
          case 'inventory': return apiClient.POST('/api/erasure/{id}/inventory', { ...options, body: { expectedFence } });
          case 'rehearse': return apiClient.POST('/api/erasure/{id}/rehearse', { ...options, body: { expectedFence, outage: order.outage } });
          case 'finish': return apiClient.POST('/api/erasure/{id}/finish', { ...options, body: { expectedFence, checkedByHand: order.checkedByHand as HandPlace[] } });
        }
      };
      return unwrap<{ id: string }>((await send()) as ApiResult, isRequest);
    },
    // Also after a refusal: a hold or another person may have changed the request.
    onSettled: () => client.invalidateQueries({ queryKey: LIST }),
  });
}

/** Ids, times and counts, as a file to keep with the order. */
export function useSaveReceipt(id: string) {
  return useMutation({
    mutationFn: async () => {
      const receipt = unwrap<Receipt>((await apiClient.GET('/api/erasure/{id}/receipt', { params: { path: { id } }, headers: INLINE_ERRORS })) as ApiResult, (value) => value.kind === 'REHEARSAL');
      const url = URL.createObjectURL(new Blob([JSON.stringify(receipt, null, 2)], { type: 'application/json' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = `erasure-rehearsal-${id}.json`;
      link.click();
      URL.revokeObjectURL(url);
    },
  });
}
