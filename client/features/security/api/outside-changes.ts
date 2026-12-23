import type { paths } from '@/lib/api/generated-types';
import { typedApiClient } from '@/lib/api/client';
import { INLINE_ERRORS } from '@/lib/api/inline-errors';
import { unwrap, type ApiResult } from '@/lib/api/unwrap';

type Answer<P extends keyof paths> = paths[P] extends { get: { responses: { 200: { content: { 'application/json': { data: infer D } } } } } } ? D : never;
export type OutsideSummary = Answer<'/api/direct-access/changes'>[number];
export type OutsideReport = Answer<'/api/direct-access/changes/{id}'>;
export type RecordingState = Answer<'/api/direct-access/state'>;

const isReport = (value: OutsideReport) => typeof value.attribution === 'string' && Array.isArray(value.named) && Array.isArray(value.gaps);

export async function fetchChanges(query: { state: 'OPEN' | 'CLOSED'; evidenceFileId?: string; caseId?: string }): Promise<OutsideSummary[]> {
  const result = await typedApiClient.GET('/api/direct-access/changes', { params: { query }, headers: INLINE_ERRORS });
  return unwrap<OutsideSummary[]>(result as ApiResult, Array.isArray);
}

export async function fetchChange(id: string): Promise<OutsideReport> {
  const result = await typedApiClient.GET('/api/direct-access/changes/{id}', { params: { path: { id } }, headers: INLINE_ERRORS });
  return unwrap<OutsideReport>(result as ApiResult, isReport);
}

export async function noteLook(id: string, note: string): Promise<OutsideReport> {
  const result = await typedApiClient.POST('/api/direct-access/changes/{id}/look', { params: { path: { id } }, body: { note }, headers: INLINE_ERRORS });
  return unwrap<OutsideReport>(result as ApiResult, isReport);
}

export async function fetchRecording(): Promise<RecordingState> {
  const result = await typedApiClient.GET('/api/direct-access/state', { headers: INLINE_ERRORS });
  return unwrap<RecordingState>(result as ApiResult, (value) => Boolean(value.sources && value.files));
}
