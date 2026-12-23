import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '@/lib/api/client';
import type { paths } from '@/lib/api/generated-types';
import { INLINE_ERRORS } from '@/lib/api/inline-errors';
import { unwrap, type ApiResult } from '@/lib/api/unwrap';

/** What is known of the time before an upload, and what of it nobody has explained. The sentences are the server's. */
export type FileTimes = paths['/api/evidence/{id}/times']['get']['responses'][200]['content']['application/json']['data'];
/** The uploader's own statement. The time carries its offset. */
export interface Collection { collectedAt?: string; collectedBy?: string; source?: string }

const isTimes = (value: FileTimes) => Array.isArray(value.lines) && Array.isArray(value.mark?.open);
const keyOf = (id: string) => ['evidence-times', id];

export function useFileTimes(id: string, { waitForReading = false } = {}) {
  return useQuery({
    queryKey: keyOf(id),
    queryFn: async () => {
      const result = await apiClient.GET('/api/evidence/{id}/times', { params: { path: { id } }, headers: INLINE_ERRORS });
      return unwrap<FileTimes>(result as ApiResult, isTimes);
    },
    retry: false,
    // Right after an upload the file is still being read. A file that stays locked is not asked about for ever.
    refetchInterval: ({ state }) => (waitForReading && state.data?.file.state === 'NOT_READ' && state.dataUpdateCount < 20 ? 3000 : false),
  });
}

function useAddition<Body>(id: string, send: (body: Body) => Promise<unknown>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body: Body) => unwrap<FileTimes>((await send(body)) as ApiResult, isTimes),
    onSuccess: (times) => queryClient.setQueryData(keyOf(id), times),
  });
}

export const useStateCollection = (id: string) =>
  useAddition(id, (body: Collection) => apiClient.POST('/api/evidence/{id}/collection', { params: { path: { id } }, body, headers: INLINE_ERRORS }));

export const useExplainTimes = (id: string) =>
  useAddition(id, (body: { explanation: string }) => apiClient.POST('/api/evidence/{id}/time-explanations', { params: { path: { id } }, body, headers: INLINE_ERRORS }));
