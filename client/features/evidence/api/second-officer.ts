import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '@/lib/api/client';
import type { components, paths } from '@/lib/api/generated-types';
import { INLINE_ERRORS } from '@/lib/api/inline-errors';
import { unwrap, type ApiResult } from '@/lib/api/unwrap';

export type Correction = components['schemas']['Correction'];
export type Contest = components['schemas']['Contest'];
export type WaitingItem = components['schemas']['WaitingForSecondOfficer'];
interface SecondOfficer { corrections: Correction[]; waiting: WaitingItem[]; askedBy: string }

type Sent<Path extends keyof paths> = paths[Path] extends { post: { requestBody?: infer Body } } ? NonNullable<Body> extends { content: { 'application/json': infer Json } } ? Json : never : never;
export type NewCorrection = Sent<'/api/claims/{id}/corrections'>;
export type NewContest = Sent<'/api/findings/{id}/contests'>;

/** Corrections of the case, and what waits for a second officer. */
export function useSecondOfficer(caseId: string) {
  return useQuery({
    queryKey: ['second-officer', caseId],
    queryFn: async () => {
      const result = (await apiClient.GET('/api/cases/{caseId}/corrections', { params: { path: { caseId } }, headers: INLINE_ERRORS })) as ApiResult;
      return unwrap<SecondOfficer>(result, (value) => Array.isArray(value.corrections) && Array.isArray(value.waiting));
    },
    retry: false,
  });
}

/** Everything here can change results, so both lists are read again, also after a refusal. */
function useChange<Input, Output>(caseId: string, send: (input: Input) => Promise<Output>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: send,
    onSettled: () => Promise.all(['amount-checks', 'second-officer'].map((key) => queryClient.invalidateQueries({ queryKey: [key, caseId] }))),
  });
}

interface Made { correction: Correction; checkedAgain: number; brokeOff: number }
const isMade = (value: Partial<Made>) => Boolean(value.correction);

export function useCorrect(caseId: string) {
  return useChange(caseId, async ({ claimId, ...body }: NewCorrection & { claimId: string }) =>
    unwrap<Made>((await apiClient.POST('/api/claims/{id}/corrections', { params: { path: { id: claimId } }, body, headers: INLINE_ERRORS })) as ApiResult, isMade));
}

export function useWithdraw(caseId: string) {
  return useChange(caseId, async ({ id, reason }: { id: string; reason: string }) =>
    unwrap<Made>((await apiClient.POST('/api/corrections/{id}/withdraw', { params: { path: { id } }, body: { reason }, headers: INLINE_ERRORS })) as ApiResult, isMade));
}

export function useContest(caseId: string) {
  return useChange(caseId, async ({ findingId, ...body }: NewContest & { findingId: string }) =>
    unwrap<{ contest: Contest; answeredBefore: boolean }>(
      (await apiClient.POST('/api/findings/{id}/contests', { params: { path: { id: findingId } }, body, headers: INLINE_ERRORS })) as ApiResult, (value) => Boolean(value.contest)));
}

const ANSWER_TO = { CORRECTION: '/api/corrections/{id}/second-review', DECISION: '/api/reviews/{id}/second-review', CONTEST: '/api/contests/{id}/second-review' } as const;
export type SecondAnswerBody = { answer: 'CONFIRMED' | 'REFUSED'; reason: string };

export function useAnswer(caseId: string) {
  return useChange(caseId, async ({ kind, id, ...body }: SecondAnswerBody & { kind: WaitingItem['kind']; id: string }) => {
    unwrap<object>((await apiClient.POST(ANSWER_TO[kind], { params: { path: { id } }, body, headers: INLINE_ERRORS })) as ApiResult, Boolean);
  });
}
