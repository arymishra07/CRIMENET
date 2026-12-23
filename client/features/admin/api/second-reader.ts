import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '@/lib/api/client';
import type { components, paths } from '@/lib/api/generated-types';
import { INLINE_ERRORS } from '@/lib/api/inline-errors';
import { unwrap, type ApiResult } from '@/lib/api/unwrap';

export type SecondReaderStatus = components['schemas']['SecondReaderStatus'];
export type Approval = NonNullable<paths['/api/second-reader/approval']['post']['requestBody']>['content']['application/json'];

const KEY = ['second-reader-status'];
const isStatus = (value: SecondReaderStatus) => Array.isArray(value.parts) && Boolean(value.month);

export function useSecondReaderStatus() {
  return useQuery({
    queryKey: KEY,
    queryFn: async () => unwrap<SecondReaderStatus>((await apiClient.GET('/api/second-reader', { headers: INLINE_ERRORS })) as ApiResult, isStatus),
    retry: false,
  });
}

export function useRecordApproval() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (body: Approval) => unwrap<SecondReaderStatus>((await apiClient.POST('/api/second-reader/approval', { body, headers: INLINE_ERRORS })) as ApiResult, isStatus),
    onSuccess: (status) => client.setQueryData(KEY, status),
  });
}

export function useWithdrawApproval() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async () => unwrap<SecondReaderStatus>((await apiClient.POST('/api/second-reader/approval/withdraw', { headers: INLINE_ERRORS })) as ApiResult, isStatus),
    onSuccess: (status) => client.setQueryData(KEY, status),
  });
}
