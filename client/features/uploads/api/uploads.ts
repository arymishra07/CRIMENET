import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '@/lib/api/client';
import type { components } from '@/lib/api/generated-types';
import { INLINE_ERRORS } from '@/lib/api/inline-errors';
import { read } from '@/lib/api/send';
import type { FirAnswer } from '@/features/evidence/api/fir';

export type UploadCase = components['schemas']['UploadCase'];
export type UploadReceipt = components['schemas']['UploadReceipt'];

const RECEIPTS = ['uploads', 'receipts'];

export const useUploadCases = () =>
  useQuery({ queryKey: ['uploads', 'cases'], queryFn: () => read<UploadCase[]>('/api/uploads/cases', {}, Array.isArray), retry: false });

/** Asked again while a virus scan is still to come. */
export const useReceipts = () => useQuery({
  queryKey: RECEIPTS,
  queryFn: () => read<UploadReceipt[]>('/api/uploads/receipts', {}, Array.isArray),
  retry: false,
  refetchInterval: ({ state }) => (state.data?.some((one) => one.scanState === 'PENDING_SCAN') ? 5000 : false),
});

/** One request per file, so that each has its own answer. Throws unless there is a receipt. */
export function useHandIn() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async ({ caseId, file, firAnswer }: { caseId: string; file: File; firAnswer?: FirAnswer['answer'] }): Promise<UploadReceipt> => {
      const result = (await apiClient.POST('/api/evidence/cases/{caseId}', {
        params: { path: { caseId } },
        body: { file },
        bodySerializer: () => {
          const form = new FormData();
          // The server reads it for the file that follows.
          if (firAnswer) form.append('firAnswer', firAnswer);
          form.append('file', file);
          return form;
        },
        headers: INLINE_ERRORS,
      })) as { data?: { data?: { receipts?: UploadReceipt[]; errors?: { error: string }[] } }; error?: { message?: string } };
      const receipt = result.data?.data?.receipts?.[0];
      if (!receipt) throw new Error(result.error?.message ?? result.data?.data?.errors?.[0]?.error ?? 'The server gave no receipt. Hand the file in again.');
      return receipt;
    },
    onSettled: () => client.invalidateQueries({ queryKey: RECEIPTS }),
  });
}
