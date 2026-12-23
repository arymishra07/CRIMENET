import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query';
import type { RecordSource } from '@/components/record-source';
import { apiClient } from '@/lib/api/client';
import { INLINE_ERRORS } from '@/lib/api/inline-errors';
import { unwrap, type ApiResult } from '@/lib/api/unwrap';

export interface MoneyNode { id: string; type: 'ACCOUNT' | 'VPA'; label: string }
export interface MoneyMap {
  nodes: MoneyNode[];
  edges: { source: string; target: string; type: 'HAS_VPA' | 'TRANSACTED'; amount?: number; count?: number }[];
}
export interface AccountRow {
  id: string;
  label: string;
  bank: string | null;
  transfers: number;
  moneyIn: number;
  moneyOut: number;
  firstAt: string;
  lastAt: string;
  /** Belongs to a protected person: it is not named and cannot be asked about. */
  protected: boolean;
}
export interface FiredRule { rule: string; value: number; threshold: number }
export interface Hop { transactionId: string; fromAccountId: string; toAccountId: string; amount: number; occurredAt: string; source: RecordSource }
export interface Trails { trails: { destinationAccountId: string; hops: Hop[] }[]; truncated: boolean; steps: number }

export interface TransferSide { id: string | null; label: string; bank: string | null }
export interface TransferRow {
  id: string;
  at: string;
  /** False: the statement gives only the day. */
  hasTime: boolean;
  from: TransferSide | null;
  to: TransferSide | null;
  otherParty: string | null;
  amount: number;
  currency: string;
  mode: string;
  narration: string | null;
  reference: string | null;
  source: RecordSource;
}
export interface TransferPage { rows: TransferRow[]; total: number; page: number; pageSize: number }

function useRead<T>(caseId: string, name: 'accounts' | 'upi-graph', isValid: (value: T) => boolean) {
  return useQuery({
    queryKey: ['money', caseId, name],
    enabled: Boolean(caseId),
    queryFn: async () => unwrap<T>((await apiClient.GET(`/api/cases/{id}/money/${name}`, { params: { path: { id: caseId } }, headers: INLINE_ERRORS })) as ApiResult, isValid),
    retry: false,
  });
}
export const useAccounts = (caseId: string) => useRead<{ rows: AccountRow[]; truncated: boolean }>(caseId, 'accounts', (page) => Array.isArray(page.rows));
export const useMoneyMap = (caseId: string) => useRead<MoneyMap>(caseId, 'upi-graph', (map) => Array.isArray(map.nodes));

function useAsk<T>(caseId: string, name: 'mule-score' | 'trail', body: Record<string, unknown>, isValid: (value: T) => boolean) {
  return useQuery({
    queryKey: ['money', caseId, name, body],
    queryFn: async () => unwrap<T>((await apiClient.POST(`/api/cases/{id}/money/${name}`, { params: { path: { id: caseId } }, body, headers: INLINE_ERRORS })) as ApiResult, isValid),
    retry: false,
  });
}
/** The rules that an account met. The server also adds up a figure to sort by; no figure is shown to an officer. */
export const useSigns = (caseId: string, accountId: string) => useAsk<{ firedRules: FiredRule[] }>(caseId, 'mule-score', { accountId }, (signs) => Array.isArray(signs.firedRules));
export const useTrails = (caseId: string, fromAccountId: string, maxDepth: number, minAmount: number) =>
  useAsk<Trails>(caseId, 'trail', { fromAccountId, maxDepth, ...(minAmount > 0 && { minAmount }) }, (found) => Array.isArray(found.trails));

export function useTransfers(caseId: string, query: Record<string, string>) {
  return useQuery({
    queryKey: ['money', caseId, 'transfers', query],
    queryFn: async () => {
      const result = (await apiClient.GET('/api/cases/{id}/money/transfers', { params: { path: { id: caseId }, query }, headers: INLINE_ERRORS })) as ApiResult;
      return unwrap<TransferPage>(result, (page) => Array.isArray(page.rows));
    },
    placeholderData: keepPreviousData,
    retry: false,
  });
}

/** The server refuses this unless the case holds a warrant for financial records. */
export function useWatchList(caseId: string) {
  return useMutation({
    mutationFn: async (accountId: string) => {
      const result = (await apiClient.POST('/api/cases/{id}/money/watch-list', {
        params: { path: { id: caseId } },
        body: { accountIds: [accountId] },
        headers: INLINE_ERRORS,
      })) as ApiResult;
      return unwrap<{ csv: string }>(result, (list) => typeof list.csv === 'string');
    },
  });
}
