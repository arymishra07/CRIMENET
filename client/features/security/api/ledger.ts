import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiClient } from '@/lib/api/client';
import { toLedgerRows } from '../components/ledger/ledger-utils';
import type { ChainCheck, LedgerProof, Verification } from '../components/ledger/types';

type Result = { data?: unknown; error?: unknown };

/** The payload of the API envelope. Any failure throws, so a caller cannot mistake it for data. */
function unwrap<T>(result: Result): T {
  if (result.error || result.data === undefined) throw result.error ?? new Error('No answer');
  const body = result.data as { data?: unknown };
  return (body && typeof body === 'object' && 'data' in body ? body.data : body) as T;
}

export function useLedgerHistory() {
  return useQuery({
    queryKey: ['ledger-tx-history'],
    queryFn: async () => {
      const result = await apiClient.GET('/api/ledger/tx-history', { params: { query: { page: '1', limit: '50' } } });
      return toLedgerRows(unwrap(result as Result));
    },
    refetchInterval: 20000,
  });
}

export function useLedgerProof(id: string | null) {
  return useQuery({
    queryKey: ['ledger-proof', id],
    enabled: id !== null,
    queryFn: async () =>
      unwrap<LedgerProof | null>((await apiClient.GET('/api/ledger/proof/{id}', { params: { path: { id: id! } } })) as Result),
  });
}

/** Per-entry checks. "Verified" appears only when the ledger answered that it is. */
export function useEntryVerification() {
  const [checks, setChecks] = useState<Record<string, Verification>>({});

  async function verify(id: string) {
    setChecks((prev) => ({ ...prev, [id]: 'checking' }));
    let outcome: Verification = 'unavailable';
    try {
      const body = unwrap<{ valid?: unknown; reason?: string }>(
        (await apiClient.GET('/api/ledger/verify-entry/{id}', { params: { path: { id } } })) as Result,
      );
      if (typeof body?.valid === 'boolean') outcome = { valid: body.valid, reason: body.reason };
    } catch {
      outcome = 'unavailable';
    }
    setChecks((prev) => ({ ...prev, [id]: outcome }));
  }

  return { checks, verify };
}

export function useChainVerification() {
  const [chain, setChain] = useState<ChainCheck | 'checking' | 'unavailable' | null>(null);

  async function verifyChain() {
    setChain('checking');
    try {
      const body = unwrap<{ intact?: unknown; checkedCount?: number; reason?: string }>(
        (await apiClient.GET('/api/ledger/verify-chain', { params: { query: {} } })) as Result,
      );
      if (typeof body?.intact !== 'boolean') return setChain('unavailable');
      setChain({ intact: body.intact, checkedCount: Number(body.checkedCount ?? 0), reason: body.reason, checkedAt: new Date().toISOString() });
    } catch {
      setChain('unavailable');
    }
  }

  return { chain, verifyChain };
}
