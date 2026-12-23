import { useMutation } from '@tanstack/react-query';
import { apiClient } from '@/lib/api/client';
import { AppError } from '@/lib/api/error';
import { INLINE_ERRORS } from '@/lib/api/inline-errors';

/** The untouched file, saved under its own name. The server writes the reason to the audit log before it answers. */
export function useOriginal(fileId: string, fileName: string) {
  return useMutation({
    mutationFn: async (reason: string) => {
      const { data, error, response } = (await apiClient.POST('/api/evidence/{id}/original', {
        params: { path: { id: fileId } }, body: { reason }, headers: INLINE_ERRORS, parseAs: 'blob',
      })) as { data?: Blob; error?: { message?: string }; response?: { status: number } };
      if (error || !data) throw new AppError(error?.message ?? 'The original could not be downloaded.', response?.status ?? 0);
      const link = document.createElement('a');
      link.href = URL.createObjectURL(data);
      link.download = fileName;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
    },
  });
}
