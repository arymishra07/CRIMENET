import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { components } from '@/lib/api/generated-types';
import { read, send } from '@/lib/api/send';

export type CaseReleases = components['schemas']['CaseReleases'];

const keyOf = (caseId: string) => ['case-releases', caseId];

export const useReleases = (caseId: string, enabled: boolean) => useQuery({
  queryKey: keyOf(caseId),
  queryFn: () => read<CaseReleases>('/api/cases/{id}/releases', { id: caseId }, (value) => Array.isArray(value.releases)),
  enabled,
  retry: false,
  staleTime: 0,
});

/** Releases a package, or withdraws a release. */
export function useReleaseStep(caseId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (step: { exportId: string; prosecutorId: string; until: string; reason: string } | { releaseId: string; reason: string }) => {
      if ('releaseId' in step) return send('POST', '/api/cases/{id}/releases/{releaseId}/withdraw', { id: caseId, releaseId: step.releaseId }, { reason: step.reason });
      const { exportId, ...body } = step;
      return send('POST', '/api/cases/{id}/export/{exportId}/releases', { id: caseId, exportId }, body);
    },
    onSettled: () => client.invalidateQueries({ queryKey: keyOf(caseId) }),
  });
}
