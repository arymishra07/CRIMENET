import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '@/lib/api/client';
import type { components } from '@/lib/api/generated-types';
import { INLINE_ERRORS } from '@/lib/api/inline-errors';
import { unwrap, type ApiResult } from '@/lib/api/unwrap';

export type SecondReaderView = components['schemas']['SecondReaderView'];
export type ReportPlace = SecondReaderView['report'][number];
export type BillView = NonNullable<SecondReaderView['bill']>;
export type Asked = NonNullable<ReportPlace['asked']>;
export type Place = { part: 'fir-fields'; page: number; field: ReportPlace['field'] } | { part: 'bill-fields'; page: number };

const isView = (value: SecondReaderView) => Array.isArray(value.parts) && Array.isArray(value.report);
const keyOf = (fileId: string) => ['second-reader', fileId];

export function useSecondReader(fileId: string) {
  return useQuery({
    queryKey: keyOf(fileId),
    queryFn: async () =>
      unwrap<SecondReaderView>((await apiClient.GET('/api/evidence/{id}/second-reader', { params: { path: { id: fileId } }, headers: INLINE_ERRORS })) as ApiResult, isView),
    retry: false,
  });
}

/** One place at a time. Nothing is asked before somebody presses the button. */
export function useAskSecondReader(fileId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (place: Place) =>
      unwrap<SecondReaderView>((await apiClient.POST('/api/evidence/{id}/second-reader', { params: { path: { id: fileId } }, body: place, headers: INLINE_ERRORS })) as ApiResult, isView),
    // Also after a failure: the server has kept what went wrong at this place.
    onSettled: () => client.invalidateQueries({ queryKey: keyOf(fileId) }),
  });
}
