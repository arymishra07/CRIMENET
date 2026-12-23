import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { components } from '@/lib/api/generated-types';
import { apiClient } from '@/lib/api/client';
import { INLINE_ERRORS } from '@/lib/api/inline-errors';
import { read, send } from '@/lib/api/send';
import { unwrap, type ApiResult } from '@/lib/api/unwrap';

export type StationAccount = components['schemas']['StationAccount'];
export type StationLogEntry = components['schemas']['StationLogEntry'];
export type Appointments = components['schemas']['StationAppointments'];

/** The server sends this many entries at once. */
const PAGE = 100;

export const useStationAccounts = () =>
  useQuery({ queryKey: ['station', 'accounts'], queryFn: () => read<StationAccount[]>('/api/station/sign-in', {}, Array.isArray), retry: false });

export const useAppointments = (enabled: boolean) =>
  useQuery({ queryKey: ['station', 'posts'], queryFn: () => read<Appointments>('/api/station/appointments', {}, (value) => Array.isArray(value.posts)), enabled, retry: false });

export const useStationLog = (enabled: boolean) => useInfiniteQuery({
  queryKey: ['station', 'log'],
  queryFn: async ({ pageParam }) => unwrap<StationLogEntry[]>(
    (await apiClient.GET('/api/station/log', { params: { query: pageParam ? { before: pageParam } : {} }, headers: INLINE_ERRORS })) as ApiResult, Array.isArray,
  ),
  initialPageParam: '',
  getNextPageParam: (page) => (page.length < PAGE ? undefined : page.at(-1)!.seq),
  enabled,
  retry: false,
});

export interface StationStep {
  method?: 'POST' | 'PATCH';
  path: string;
  id?: string;
  body?: object;
}

/** One change. The lists are read again either way, so they show what the server holds. */
export function useStationStep() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ method = 'POST', path, id, body }: StationStep) => send(method, `/api/station/${path}`, id ? { id } : {}, body),
    onSettled: () => client.invalidateQueries({ queryKey: ['station'] }),
  });
}
