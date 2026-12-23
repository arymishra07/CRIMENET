import { typedApiClient } from '@/lib/api/client';
import { INLINE_ERRORS } from '@/lib/api/inline-errors';
import { unwrap, type ApiResult } from '@/lib/api/unwrap';
import type { AccessGrant, AccessRequest, Decision, EmergencyRecord, GraphChange, Verdict } from '../types';

const isList = (key: string) => (value: Record<string, unknown>) => Array.isArray(value[key]);

export async function fetchRequests(box: 'inbox' | 'mine'): Promise<AccessRequest[]> {
  const result = await typedApiClient.GET('/api/access-requests', {
    params: { query: { box } },
    headers: INLINE_ERRORS,
  });
  return unwrap<{ requests: AccessRequest[] }>(result as ApiResult, isList('requests')).requests;
}

export async function fetchGrants(): Promise<AccessGrant[]> {
  const result = await typedApiClient.GET('/api/access-requests/grants/mine', { headers: INLINE_ERRORS });
  return unwrap<{ grants: AccessGrant[] }>(result as ApiResult, isList('grants')).grants;
}

export async function fetchEmergencyRecords(): Promise<EmergencyRecord[]> {
  const result = await typedApiClient.GET('/api/access/break-glass', { headers: INLINE_ERRORS });
  return unwrap<{ reviews: EmergencyRecord[] }>(result as ApiResult, isList('reviews')).reviews;
}

/** A refused write throws with the server's own words. */
function checked(result: ApiResult): { data?: unknown } | undefined {
  if (result.error) throw new Error(result.error.message ?? 'The request failed.');
  return result.data;
}

export async function decideFile(requestId: string, itemId: string, decision: Decision, reason: string) {
  const result = await typedApiClient.POST('/api/access-requests/{id}/items/{itemId}/decide', {
    params: { path: { id: requestId, itemId } },
    body: reason ? { decision, reason } : { decision },
    headers: INLINE_ERRORS,
  });
  const body = checked(result as ApiResult) as { data?: { awaitingSecondApproval?: boolean } } | undefined;
  return { awaitingSecondApproval: Boolean(body?.data?.awaitingSecondApproval) };
}

export async function withdrawRequest(id: string): Promise<void> {
  checked(
    (await typedApiClient.POST('/api/access-requests/{id}/withdraw', {
      params: { path: { id } },
      headers: INLINE_ERRORS,
    })) as ApiResult,
  );
}

export async function endGrant(id: string): Promise<void> {
  checked(
    (await typedApiClient.DELETE('/api/access-requests/grants/{id}', {
      params: { path: { id } },
      body: {},
      headers: INLINE_ERRORS,
    })) as ApiResult,
  );
}

export async function recordVerdict(id: string, verdict: Verdict, reason: string): Promise<void> {
  checked(
    (await typedApiClient.POST('/api/access/break-glass/{id}/review', {
      params: { path: { id } },
      body: { verdict, reason },
      headers: INLINE_ERRORS,
    })) as ApiResult,
  );
}

export async function fetchGraphChanges(): Promise<GraphChange[]> {
  const result = await typedApiClient.GET('/api/nl-query/changes', { headers: INLINE_ERRORS });
  return unwrap<GraphChange[]>(result as ApiResult, Array.isArray);
}

export async function decideGraphChange(threadId: string, decision: 'approve' | 'reject'): Promise<string> {
  const result = await typedApiClient.POST('/api/nl-query/chat/{threadId}/resume', {
    params: { path: { threadId } },
    body: { decision },
    headers: INLINE_ERRORS,
  });
  const body = checked(result as ApiResult) as { data?: { results?: { message?: string; error?: string }[] } } | undefined;
  const outcome = body?.data?.results?.[0];
  if (outcome?.error) throw new Error(`${outcome.message} ${outcome.error}`);
  return outcome?.message ?? 'Decision recorded.';
}
