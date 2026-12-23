import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '@/lib/api/client';
import { AppError } from '@/lib/api/error';
import { INLINE_ERRORS } from '@/lib/api/inline-errors';
import { unwrap, type ApiResult } from '@/lib/api/unwrap';
import type { AuthenticatorAge } from '@/features/auth/api/second-factor';

export interface Account {
  id: string;
  name: string;
  email: string;
  role: string | null;
  stationName: string | null;
  suspended: boolean;
  twoStepOn: boolean;
  authenticator?: AuthenticatorAge | null;
  openSessions: number;
}

export interface Invitation {
  id: string;
  email: string;
  role: string;
  policeStationId: string | null;
  status: 'PENDING' | 'ACTIVE' | 'REVOKED' | string;
  expiresAt: string;
}

export interface Station {
  id: string;
  name: string;
}

/** A refusal becomes an error carrying what the server said. */
function check(result: ApiResult) {
  if (result.error) throw new AppError(result.error.message ?? 'The request failed.', result.response?.status ?? 0);
}

export function useAccounts() {
  return useQuery({
    queryKey: ['admin', 'accounts'],
    queryFn: async () => {
      const res = (await apiClient.GET('/api/users', {
        params: { query: { pageSize: '100' } },
        headers: INLINE_ERRORS,
      })) as ApiResult;
      return unwrap<{ data: Account[]; total: number }>(res, (page) => Array.isArray(page.data));
    },
    retry: false,
  });
}

export function useInvitations() {
  return useQuery({
    queryKey: ['admin', 'invitations'],
    queryFn: async () => {
      const res = (await apiClient.GET('/api/invited-users', { headers: INLINE_ERRORS })) as ApiResult;
      return unwrap<Invitation[]>(res, (rows) => Array.isArray(rows));
    },
    retry: false,
  });
}

export function useStations() {
  return useQuery({
    queryKey: ['admin', 'stations'],
    queryFn: async () => {
      const res = (await apiClient.GET('/api/police-stations', {
        params: { query: { pageSize: '100' } },
        headers: INLINE_ERRORS,
      })) as ApiResult;
      return unwrap<{ data: Station[] }>(res, (page) => Array.isArray(page.data)).data;
    },
    retry: false,
  });
}

function useRefresh() {
  const client = useQueryClient();
  return () => client.invalidateQueries({ queryKey: ['admin'] });
}

export function useInvite() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: async (body: { email: string; role: string; policeStationId: string | null }) => {
      check((await apiClient.POST('/api/invited-users', { body, headers: INLINE_ERRORS })) as ApiResult);
    },
    onSuccess: refresh,
  });
}

export function useInvitationAction() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: async ({ id, action }: { id: string; action: 'revoke' | 'resend' }) => {
      const options = { params: { path: { id } }, headers: INLINE_ERRORS };
      check((action === 'revoke'
        ? await apiClient.POST('/api/invited-users/{id}/revoke', options)
        : await apiClient.POST('/api/invited-users/{id}/resend', options)) as ApiResult);
    },
    onSuccess: refresh,
  });
}

export function useAccountAction() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: async ({ id, action, reason }: {
      id: string;
      action: 'suspend' | 'restore' | 'end-sessions' | 'reset-second-factor';
      /** Needed for the reset only. */
      reason?: string;
    }) => {
      const options = { params: { path: { id } }, headers: INLINE_ERRORS };
      const send = {
        suspend: () => apiClient.POST('/api/users/{id}/suspend', options),
        restore: () => apiClient.POST('/api/users/{id}/restore', options),
        'end-sessions': () => apiClient.POST('/api/users/{id}/end-sessions', options),
        'reset-second-factor': () => apiClient.POST('/api/users/{id}/reset-second-factor', { ...options, body: { reason } }),
      }[action];
      check((await send()) as ApiResult);
    },
    onSuccess: refresh,
  });
}

export interface AuthenticatorDemand {
  userId?: string;
  policeStationId?: string;
  reason: string;
  signOutNow: boolean;
}

export function useDemandAuthenticator() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: async (body: AuthenticatorDemand) => {
      const res = (await apiClient.POST('/api/users/demand-new-authenticator', { body, headers: INLINE_ERRORS })) as ApiResult;
      return unwrap<{ accounts: number; ownAccountLeftOut: boolean }>(res, (answer) => typeof answer.accounts === 'number');
    },
    onSuccess: refresh,
  });
}
