import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '@/lib/api/client';
import type { components } from '@/lib/api/generated-types';
import { INLINE_ERRORS } from '@/lib/api/inline-errors';
import { unwrap, type ApiResult } from '@/lib/api/unwrap';

export interface ExportRecord {
  id: string;
  /** AWAITING_APPROVAL: there is no package yet. */
  status: string;
  /** Set when the manifest's hash was recorded on the ledger. */
  ledgerAnchorId?: string | null;
}
export type CaseExport = components['schemas']['CaseExportView'];
export type ExportPreview = components['schemas']['CaseExportPreview'];

export const exportDownloadUrl = (caseId: string, exportId: string) => `/api/cases/${caseId}/export/${exportId}/download`;

/** Throws, with the server's reason, unless the package is complete or a second officer now has to approve it. */
export async function requestExport(caseId: string, reason?: string): Promise<ExportRecord> {
  const res = (await apiClient.POST('/api/cases/{id}/export', { params: { path: { id: caseId } }, body: reason ? { reason } : {} })) as {
    data?: { data?: ExportRecord };
    error?: { message?: string };
  };
  const record = res.data?.data;
  if (res.error || !record || !['COMPLETED', 'AWAITING_APPROVAL'].includes(record.status)) throw new Error(res.error?.message || 'The export did not complete.');
  return record;
}

const keyOf = (caseId: string) => ['case-exports', caseId];

export function useCaseExports(caseId: string, enabled: boolean) {
  return useQuery({
    queryKey: keyOf(caseId),
    queryFn: async () => {
      const result = (await apiClient.GET('/api/cases/{id}/exports', { params: { path: { id: caseId } }, headers: INLINE_ERRORS })) as ApiResult;
      return unwrap<CaseExport[]>(result, Array.isArray);
    },
    enabled,
    retry: false,
    // Another officer decides; what is shown must not be from the last visit.
    staleTime: 0,
  });
}

export function useRequestExport(caseId: string) {
  const client = useQueryClient();
  return useMutation({ mutationFn: (reason?: string) => requestExport(caseId, reason), onSettled: () => client.invalidateQueries({ queryKey: keyOf(caseId) }) });
}

/** With an id: the files of that request, for the officer who decides about it. */
export function useExportPreview(caseId: string) {
  return useMutation({
    mutationFn: async (exportId?: string) => {
      const result = (await apiClient.POST('/api/cases/{id}/export/preview', { params: { path: { id: caseId } }, body: exportId ? { exportId } : {}, headers: INLINE_ERRORS })) as ApiResult;
      return unwrap<ExportPreview>(result, (value) => Array.isArray(value.files));
    },
  });
}

export type ExportStep = 'approve' | 'refuse' | 'withdraw';

export function useDecideExport(caseId: string, exportId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async ({ step, reason }: { step: ExportStep; reason?: string }) => {
      const result = (await apiClient.POST(`/api/cases/{id}/export/{exportId}/${step}`, {
        params: { path: { id: caseId, exportId } }, ...(step !== 'approve' && { body: { reason } }), headers: INLINE_ERRORS,
      })) as ApiResult;
      return unwrap<{ id: string }>(result, (value) => typeof value.id === 'string');
    },
    // Also after a refusal: somebody else may have decided already.
    onSettled: () => client.invalidateQueries({ queryKey: keyOf(caseId) }),
  });
}
