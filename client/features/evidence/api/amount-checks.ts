import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '@/lib/api/client';
import type { components, paths } from '@/lib/api/generated-types';
import { INLINE_ERRORS } from '@/lib/api/inline-errors';
import { unwrap, type ApiResult } from '@/lib/api/unwrap';

interface ShownAmount { label: string; text: string; rounded?: string }
interface FileRow { evidenceFileId: string; row: number }

/** What the rule wrote down about its own work. */
export interface AmountDetail {
  rule: { id: string; version: string };
  rounding: 'EXACT' | 'WHOLE_RUPEE' | null;
  reasons: { code: string; text: string; evidenceFileId?: string }[];
  arithmetic: { amounts: ShownAmount[]; operation: string; stated?: ShownAmount; difference: { text: string } } | null;
  authority?: { state: string; method: string; recordedBy: string; recordedAt: string } | null;
  repeated?: (FileRow & { sameAs: FileRow })[];
  balanceJumps?: FileRow[];
}
export interface AmountScope { checked: string; invoiceId?: string | null; revision?: string | null; issuer?: string | null; account?: string | null }

type Finding = components['schemas']['Finding'];
export type AmountCheck = Omit<Finding, 'detail' | 'scope'> & { detail: AmountDetail; scope: AmountScope };
export type AmountClaim = components['schemas']['ClaimSource'];
/** The generated type of a place is only `unknown`, because it may be null. */
export type AmountPlace = { kind: 'page'; page: number } | { kind: 'row'; row: number };

interface AmountChecks {
  total: number;
  findings: AmountCheck[];
  failedChecks: { id: string; error: string; finishedAt: string }[];
}

export function useAmountChecks(caseId: string) {
  return useQuery({
    queryKey: ['amount-checks', caseId],
    queryFn: async () => {
      const result = (await apiClient.GET('/api/cases/{caseId}/findings', {
        params: { path: { caseId }, query: { method: 'exact-amounts', pageSize: 100 } },
        headers: INLINE_ERRORS,
      })) as ApiResult;
      return unwrap<AmountChecks>(result, (value) => Array.isArray(value.findings) && Array.isArray(value.failedChecks));
    },
    retry: false,
  });
}

type ReviewBody = NonNullable<paths['/api/findings/{id}/reviews']['post']['requestBody']>['content']['application/json'];

/** Also after a refusal the list is read again: someone else may have decided in the meantime. */
export function useDecide(caseId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...body }: ReviewBody & { id: string }) => {
      const result = (await apiClient.POST('/api/findings/{id}/reviews', { params: { path: { id } }, body, headers: INLINE_ERRORS })) as ApiResult;
      return unwrap<{ id: string }>(result, (value) => Boolean(value.id));
    },
    onSettled: () => Promise.all(['amount-checks', 'second-officer'].map((key) => queryClient.invalidateQueries({ queryKey: [key, caseId] }))),
  });
}

export const ORIGINS = ['AUTHENTICATED', 'NOT_CONFIRMED', 'UNAVAILABLE'] as const;
export type Origin = (typeof ORIGINS)[number];

interface Comparison {
  invoiceFileId: string;
  sourceFileId: string;
  /** Left out, both papers have to state the same rule. */
  rounding?: 'EXACT' | 'WHOLE_RUPEE';
  /** What the officer found out about who sent the other paper. Recorded before the comparison. */
  origin?: { state: Origin; how: string };
  onOriginRecorded: () => void;
}

/** Answers with what the server says about the comparison. The result itself comes with the list. */
export function useCompare(caseId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ origin, onOriginRecorded, ...files }: Comparison) => {
      if (origin) {
        const recorded = (await apiClient.POST('/api/cases/{caseId}/evidence/{evidenceFileId}/authority', {
          params: { path: { caseId, evidenceFileId: files.sourceFileId } }, body: origin, headers: INLINE_ERRORS,
        })) as ApiResult;
        unwrap<{ claimId: string }>(recorded, (value) => Boolean(value.claimId));
        onOriginRecorded();
      }
      const result = (await apiClient.POST('/api/cases/{caseId}/financial-comparisons', {
        params: { path: { caseId } }, body: { check: 'INVOICE_TOTAL', ...files }, headers: INLINE_ERRORS,
      })) as ApiResult & { data?: { message?: string } };
      unwrap<AmountCheck>(result, (value) => Boolean(value.outcome));
      return result.data?.message ?? 'Comparison made';
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['amount-checks', caseId] }),
  });
}
