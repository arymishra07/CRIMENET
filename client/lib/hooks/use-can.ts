import { useQuery } from '@tanstack/react-query';
import { apiClient } from '../api/client';

export function usePermissions() {
  return useQuery({
    queryKey: ['permissions'],
    queryFn: async () => {
      const { data, error } = await apiClient.GET('/api/me/permissions');
      if (error) throw error;
      const body = data?.data ?? data;
      return Array.isArray(body) ? body : (body?.permissions ?? []);
    },
    staleTime: 5 * 60 * 1000,
  });
}

export function useCan(resource: string, action: string, caseId?: string): boolean {
  const { data: permissions } = usePermissions();
  
  if (!permissions) return false;
  
  // Assume permissions array from API looks like { resource, action, caseId?, scope }
  // Find a matching grant
  const hasAccess = Array.isArray(permissions) ? permissions.some((p: any) => {
    if (p.resource !== resource && p.resource !== '*') return false;
    if (p.action !== action && p.action !== '*') return false;
    if (caseId && p.caseId && p.caseId !== caseId) return false;
    return true;
  }) : false;
  
  return hasAccess;
}
