import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '@/lib/api/client';
import { AppError } from '@/lib/api/error';
import type { paths } from '@/lib/api/generated-types';
import { INLINE_ERRORS } from '@/lib/api/inline-errors';
import { unwrap, type ApiResult } from '@/lib/api/unwrap';

type Answer<Path extends keyof paths, Method extends keyof paths[Path], Status extends number> = paths[Path][Method] extends {
  responses: Record<Status, { content: { 'application/json': { data: infer Data } } }>;
}
  ? Data
  : never;

export type Media = Answer<'/api/evidence/{id}/media', 'get', 200>;
export type FrameLink = Media['links'][number];
export type FrameSearch = Answer<'/api/evidence/{id}/media/frame-candidates', 'post', 200>;
/** `at` in seconds, or `pts` for one exact frame. Neither: the overview. */
export type Moment = { at?: number; pts?: string };

const asResult = (answer: unknown) => answer as ApiResult;

export function useMedia(id: string) {
  return useQuery({
    queryKey: ['evidence-media', id],
    queryFn: async () => {
      const result = await apiClient.GET('/api/evidence/{id}/media', { params: { path: { id } }, headers: INLINE_ERRORS });
      return unwrap<Media>(asResult(result), (value) => Array.isArray(value.links) && Array.isArray(value.corrections));
    },
    retry: false,
  });
}

/** One moment as a picture that carries the viewer's name. Each view asks for its own single-use token. */
export function useMoment(id: string) {
  return useMutation({
    mutationFn: async (moment: Moment) => {
      const session = await apiClient.GET('/api/evidence/{id}/viewer-session', { params: { path: { id } }, headers: INLINE_ERRORS });
      const { tokenId } = unwrap<{ tokenId: string }>(asResult(session), (value) => Boolean(value.tokenId));
      const at = moment.at === undefined ? {} : { at: String(moment.at) };
      const pts = moment.pts === undefined ? {} : { pts: moment.pts };
      const view = (await apiClient.GET('/api/evidence/{id}/media/view', {
        params: { path: { id }, query: { token: tokenId, ...at, ...pts } },
        headers: INLINE_ERRORS,
        parseAs: 'blob',
      })) as { data?: Blob; error?: { message?: string }; response: { status: number; headers: Headers } };
      if (view.error || !view.data) throw new AppError(view.error?.message ?? 'This moment could not be shown.', view.response.status);
      const { headers } = view.response;
      const seconds = headers.get('X-Media-Seconds');
      return {
        image: view.data,
        seconds: seconds === null ? null : Number(seconds),
        previous: headers.get('X-Media-Previous'),
        next: headers.get('X-Media-Next'),
      };
    },
  });
}

export function useCorrectClock(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body: { startsAt: string; source: string; reason: string }) => {
      const result = await apiClient.POST('/api/evidence/{id}/media/clock-corrections', { params: { path: { id } }, body, headers: INLINE_ERRORS });
      return unwrap<{ id: string }>(asResult(result), (value) => Boolean(value.id));
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['evidence-media', id] }),
  });
}

export function useFrameSearch(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const result = await apiClient.POST('/api/evidence/{id}/media/frame-candidates', { params: { path: { id } }, body: {}, headers: INLINE_ERRORS });
      return unwrap<FrameSearch>(asResult(result), (value) => typeof value.found === 'number');
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['evidence-media'] }),
  });
}

export function useReviewLink() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ linkId, ...body }: { linkId: string; decision: 'CONFIRMED' | 'REJECTED'; reason: string }) => {
      const result = await apiClient.POST('/api/evidence/media-links/{linkId}/review', { params: { path: { linkId } }, body, headers: INLINE_ERRORS });
      return unwrap<{ decision: string }>(asResult(result), (value) => Boolean(value.decision));
    },
    // The same link shows in the panel of the picture and in that of the video.
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['evidence-media'] }),
  });
}
