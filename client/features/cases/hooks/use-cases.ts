import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '@/lib/api/client';
import { AppError } from '@/lib/api/error';
import { INLINE_ERRORS } from '@/lib/api/inline-errors';

export interface Case {
  id: string;
  title: string;
  description: string | null;
  status: string;
  severity: string;
  policeStationId: string;
  createdAt: string;
  updatedAt: string;
}

export function useCases(params?: any) {
  return useQuery({
    queryKey: ['cases', params],
    queryFn: async () => {
      const { data, error } = await apiClient.GET('/api/cases', { params: { query: params } });
      if (error) throw new AppError(error.message || 'Failed to fetch cases', 500);
      return data?.data;
    }
  });
}

export function useCase(id: string) {
  return useQuery({
    queryKey: ['cases', id],
    queryFn: async () => {
      const { data, error } = await apiClient.GET('/api/cases/{caseId}', { params: { path: { caseId: id } } });
      if (error) throw new AppError(error.message || 'Failed to fetch case', 500);
      return data?.data;
    }
  });
}

/** What the officer reads back from a report on file. */
export type ReadBackField = 'firNumber' | 'firYear' | 'policeStationId' | 'occurredAt' | 'registeredAt' | 'offenceSectionIds' | 'narrative';

export interface NewCase {
  firNumber: string;
  firYear: number;
  policeStationId: string;
  offenseType: string;
  narrative: string;
  occurredAt: string;
  registeredAt: string;
  classification: 'ROUTINE' | 'SENSITIVE' | 'RESTRICTED';
  offenceSectionIds: string[];
  latitude?: number;
  longitude?: number;
  /** Sent when the values came from a police report on file, after the officer has read each back. */
  /** An FIR that was given first. It becomes the FIR of this case. */
  fir?: { intakeId: string; filledInByHand: boolean };
  readBack?: { evidenceFileId: string; confirmed: ReadBackField[] };
}

/** The server's message plus its field errors, as one readable line. Never an object. */
function failureText(body: unknown, status: number): string {
  const { message, details } = (body ?? {}) as { message?: unknown; details?: unknown };
  const base = typeof message === 'string' && message ? message : `The case was not created (status ${status}).`;
  if (!details || typeof details !== 'object') return base;
  const fields = Object.entries(details)
    .map(([field, errors]) => (Array.isArray(errors) ? `${field}: ${errors.join(', ')}` : ''))
    .filter(Boolean);
  return fields.length ? `${base} (${fields.join('; ')})` : base;
}

export function useCreateCase() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body: NewCase): Promise<{ id: string }> => {
      const { data, error, response } = await apiClient.POST('/api/cases', { body, headers: INLINE_ERRORS });
      if (error || !data?.data?.id) {
        throw new AppError(failureText(error, response.status), response.status);
      }
      return data.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['cases'] });
      queryClient.invalidateQueries({ queryKey: ['fir-waiting'], exact: true });
    }
  });
}

export function useUpdateCase() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...body }: { id: string } & any) => {
      const { data, error } = await apiClient.PATCH('/api/cases/{caseId}', { params: { path: { caseId: id } }, body });
      if (error) throw new AppError(error.message || 'Failed to update case', 500);
      return data?.data;
    },
    onSuccess: (data, variables) => {
      queryClient.invalidateQueries({ queryKey: ['cases'] });
      queryClient.invalidateQueries({ queryKey: ['cases', variables.id] });
    }
  });
}
