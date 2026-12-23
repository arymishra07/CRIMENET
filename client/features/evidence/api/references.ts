import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '@/lib/api/client';
import type { components } from '@/lib/api/generated-types';
import { INLINE_ERRORS } from '@/lib/api/inline-errors';
import { unwrap, type ApiResult } from '@/lib/api/unwrap';

export type Reference = components['schemas']['AuthorisedReference'];
export interface FieldValue { field: string; value: string; page?: number }
export interface NewReference {
  evidenceFileId: string;
  agency: string;
  authorisedBy: string;
  authorityReference: string;
  receivedHow: string;
  receivedOn: string;
  statedSha256?: string;
  covers: FieldValue[];
}

type Finding = components['schemas']['Finding'];
/** What the rule wrote down about one field. */
export interface FieldDetail {
  state: 'MATCHES' | 'DIFFERS' | 'NOT_COVERED';
  says: string;
  value: string;
  referenceValue: string | null;
  reasons: { code: string; text: string }[];
  reference: { evidenceFileId: string; agency: string; authorisedBy: string; authorityReference: string; test: boolean; signer: { name: string | null; issuer: string | null } | null };
  limits: string[];
}
export type FieldCheck = Omit<Finding, 'detail' | 'scope'> & { detail: FieldDetail; scope: { field: string } };
interface FieldChecks { total: number; findings: FieldCheck[] }

const LIST = '/api/cases/{caseId}/authorised-references';
const referencesOf = (caseId: string) => ['authorised-references', caseId];
const checksOf = (caseId: string) => ['reference-checks', caseId];

export function useReferences(caseId: string) {
  return useQuery({
    queryKey: referencesOf(caseId),
    queryFn: async () => {
      const result = (await apiClient.GET(LIST, { params: { path: { caseId } }, headers: INLINE_ERRORS })) as ApiResult;
      return unwrap<Reference[]>(result, Array.isArray);
    },
    retry: false,
  });
}

export function useReferenceChecks(caseId: string) {
  return useQuery({
    queryKey: checksOf(caseId),
    queryFn: async () => {
      const result = (await apiClient.GET('/api/cases/{caseId}/findings', {
        params: { path: { caseId }, query: { method: 'authorised-reference-check', pageSize: 100 } }, headers: INLINE_ERRORS,
      })) as ApiResult;
      return unwrap<FieldChecks>(result, (value) => Array.isArray(value.findings));
    },
    retry: false,
  });
}

export function useAddReference(caseId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (body: NewReference) => {
      const result = (await apiClient.POST(LIST, { params: { path: { caseId } }, body, headers: INLINE_ERRORS })) as ApiResult;
      return unwrap<Reference>(result, (value) => typeof value.sha256 === 'string');
    },
    // A result that rests on the earlier entry has to say so.
    onSuccess: () => Promise.all([referencesOf(caseId), checksOf(caseId)].map((queryKey) => client.invalidateQueries({ queryKey }))),
  });
}

export function useCompareWithReference(caseId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (body: { referenceFileId: string; subjectFileId: string; fields: FieldValue[] }) => {
      const result = (await apiClient.POST('/api/cases/{caseId}/reference-checks', { params: { path: { caseId } }, body, headers: INLINE_ERRORS })) as ApiResult;
      return unwrap<FieldCheck[]>(result, Array.isArray);
    },
    onSuccess: () => client.invalidateQueries({ queryKey: checksOf(caseId) }),
  });
}
