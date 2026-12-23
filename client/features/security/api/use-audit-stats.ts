import { useQuery } from '@tanstack/react-query';
import { apiClient as api } from '@/lib/api/client';
import { components } from '@/lib/api/generated-types';

export type AuditStats = components['schemas']['AuditStats'];

export function useAuditStats() {
  return useQuery({
    queryKey: ['audit-stats'],
    queryFn: async () => {
      const { data, error } = await api.GET('/api/audit/stats');
      if (error) throw error;
      return data?.data as AuditStats;
    },
    refetchInterval: 10000,
  });
}
