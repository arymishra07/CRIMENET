import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { read, send } from '@/lib/api/send';
import type { Protection, Standing } from '../lib/protection';

const PATH = '/api/people/links/{linkId}/protection';

/** What was loaded before may hold a name that is hidden now, or hide one that is open now, on any screen. */
export async function forgetNames(queryClient: QueryClient): Promise<void> {
  queryClient.removeQueries({ type: 'inactive' });
  await queryClient.invalidateQueries();
}

/** `linkId` is the entry of the person in the case, not the person. */
export function useProtection(linkId: string) {
  return useQuery({
    queryKey: ['people', 'protection', linkId],
    queryFn: () => read<Protection>(PATH, { linkId }, (value) => Array.isArray(value.history)),
    retry: false,
  });
}

export function useMark(linkId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: Standing & { version: number; reason?: string }) => send('POST', PATH, { linkId }, body),
    onSuccess: () => forgetNames(queryClient),
  });
}

/** Opens one name for this officer until they sign out. */
export function useShowName(linkId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (reason: string) => send('POST', '/api/unmask', {}, { personCaseId: linkId, reason }),
    onSuccess: () => forgetNames(queryClient),
  });
}
