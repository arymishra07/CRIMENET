import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { components } from '@/lib/api/generated-types';
import { read, send } from '@/lib/api/send';

export type ExpertOpinion = components['schemas']['ExpertOpinion'];

const keyOf = (fileId: string) => ['expert-opinions', fileId];

export const useOpinions = (fileId: string) =>
  useQuery({ queryKey: keyOf(fileId), queryFn: () => read<ExpertOpinion[]>('/api/evidence/{id}/opinions', { id: fileId }, Array.isArray), retry: false });

export function useWriteOpinion(fileId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (opinion: string) => send('POST', '/api/evidence/{id}/opinions', { id: fileId }, { opinion }),
    onSettled: () => client.invalidateQueries({ queryKey: keyOf(fileId) }),
  });
}

/** Looks for copies of the file and for its times again. Decides nothing. */
export const useStartChecks = (fileId: string) => useMutation({ mutationFn: () => send('POST', '/api/evidence/{id}/checks', { id: fileId }) });
