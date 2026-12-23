import { useQuery } from '@tanstack/react-query';
import { apiClient as api } from '@/lib/api/client';
import { unwrap } from '@/lib/api/unwrap';
import type { components } from '@/lib/api/generated-types';

export type DashboardSummary = components['schemas']['DashboardSummary'];

export function useDashboardSummary() {
    return useQuery({
        queryKey: ['dashboard', 'summary'],
        queryFn: async () =>
            unwrap<DashboardSummary>(await api.GET('/api/dashboard/summary'), (value) => typeof value.role === 'string'),
        staleTime: 30000,
        refetchInterval: 30000,
    });
}
