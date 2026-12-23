import { typedApiClient } from '@/lib/api/client';
import { INLINE_ERRORS } from '@/lib/api/inline-errors';
import { unwrap, type ApiResult } from '@/lib/api/unwrap';

export interface SecurityAlert {
  id: string;
  kind: string;
  severity: string;
  status: 'OPEN' | 'ACK' | 'CLOSED';
  createdAt: string;
  user: { id: string; name: string; role: string | null };
  handledBy: string | null;
  facts: { name: string; value: string }[];
}

export async function fetchAlerts(show: 'unresolved' | 'closed'): Promise<SecurityAlert[]> {
  const result = await typedApiClient.GET('/api/insider/security-alerts', {
    params: { query: { show } },
    headers: INLINE_ERRORS,
  });
  return unwrap<SecurityAlert[]>(result as ApiResult, Array.isArray);
}

export async function setAlertStatus(id: string, status: 'ACK' | 'CLOSED'): Promise<void> {
  const result = (await typedApiClient.PATCH('/api/insider/security-alerts/{id}', {
    params: { path: { id } },
    body: { status },
    headers: INLINE_ERRORS,
  })) as ApiResult;
  if (result.error) throw new Error(result.error.message ?? 'The request failed.');
}
