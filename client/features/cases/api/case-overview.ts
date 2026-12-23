/**
 * Case overview and journal. These two paths are not in the generated OpenAPI types yet,
 * so they are described here, narrowly, until `gen:api` is run.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Client } from 'openapi-fetch';
import { typedApiClient } from '@/lib/api/client';
import { INLINE_ERRORS } from '@/lib/api/inline-errors';
import { AppError } from '@/lib/api/error';

export type Classification = 'ROUTINE' | 'SENSITIVE' | 'RESTRICTED';
export type CaseStatus = 'OPEN' | 'UNDER_INVESTIGATION' | 'CLOSED' | 'ARCHIVED';
export type JournalKind = 'NOTE' | 'FINDING' | 'DECISION' | 'QUERY';

/** `total` counts everything stored; `items` may be the first page of it. */
export interface Listed<T> {
  total: number;
  items: T[];
}

export interface OffenceSectionItem {
  id: string;
  code: string;
  act: 'BNS' | 'BNSS' | 'IPC' | 'SPECIAL';
  title: string;
  ipcEquivalent: string | null;
  category: string | null;
  isSexualOffence: boolean;
  isHeinous: boolean;
}

export interface CaseOfficer {
  id: string;
  name: string;
  userRole: string | null;
  assignmentRole: string;
}

export interface CaseDetails {
  id: string;
  firNumber: string;
  firYear: number;
  offenseType: string;
  narrative: string;
  status: CaseStatus;
  classification: Classification;
  legalHold: boolean;
  occurredAt: string;
  registeredAt: string;
  updatedAt: string;
  policeStation: { name: string; code: string; district: string; state: string } | null;
}

export interface CasePerson {
  key: string;
  personId: string | null;
  name: string | null;
  aliases: string[];
  roles: string[];
  protected: boolean;
  /** Protected, and opened by this officer for this sign-in. */
  shown?: boolean;
  /** Null: nobody marked the person in this case. */
  mark?: { sensitivity: string; under18: boolean } | null;
  /** Hidden only because a protected person of the case has the same name. */
  sameName?: boolean;
  /** Not sent by the overview endpoint yet; shown as soon as it is. */
  identitySource?: string | null;
}

export interface CasePhone {
  key: string;
  number: string | null;
  carrier: string | null;
  protected: boolean;
  callCount: number;
}

export interface CaseAccount {
  key: string;
  accountNumber: string | null;
  bankName: string | null;
  protected: boolean;
  transactionCount: number;
}

export interface CaseVehicle {
  key: string;
  plateNumber: string | null;
  vehicleType: string | null;
  ownerName: string | null;
  ownershipConfirmed: boolean;
  protected: boolean;
}

export interface LinkedCase {
  id: string;
  firNumber: string;
  firYear: number;
  offenseType: string;
  status: CaseStatus;
  classification: Classification;
  policeStation: { name: string } | null;
  sharedPeople: Array<{ name: string | null; protected: boolean }>;
}

export interface JournalEntry {
  id: string;
  kind: JournalKind | 'EXPORT';
  summary: string;
  refs: string[];
  createdAt: string;
  authorName: string | null;
  authorRole: string | null;
}

/** A `null` section means the caller's role may not see it. It never means "none". */
export interface CaseOverviewData {
  case: CaseDetails;
  offenceSections: OffenceSectionItem[];
  officers: CaseOfficer[];
  people: (Listed<CasePerson> & { protectedCount?: number }) | null;
  phones: Listed<CasePhone> | null;
  accounts: Listed<CaseAccount> | null;
  vehicles: Listed<CaseVehicle> | null;
  linkedCases: Listed<LinkedCase> | null;
  /** The FIR is no evidence, so it is not in `total`. */
  evidence: { total: number; byStatus: Record<string, number>; fir?: number; looksLikeFir?: number; waiting?: number } | null;
  pendingReviews: number | null;
  journal: Listed<JournalEntry>;
}

export interface NewJournalEntry {
  kind: JournalKind;
  summary: string;
  refs: string[];
}

interface Envelope<T> {
  success: boolean;
  message: string;
  data: T;
}
type Json<T> = { content: { 'application/json': T } };
type Failure = Json<{ success: boolean; message: string }>;

type CasePaths = {
  '/api/cases/{caseId}/overview': {
    get: {
      parameters: { path: { caseId: string } };
      responses: { 200: Json<Envelope<CaseOverviewData>>; default: Failure };
    };
  };
  '/api/cases/{caseId}/journal': {
    post: {
      parameters: { path: { caseId: string } };
      requestBody: Json<NewJournalEntry>;
      responses: { 201: Json<Envelope<{ id: string }>>; default: Failure };
    };
  };
};

/** The shared client (same redirects and headers), narrowed to the two paths above. */
const caseApi = typedApiClient as unknown as Client<CasePaths>;

export const overviewKey = (caseId: string) => ['cases', 'overview', caseId] as const;

export function useCaseOverview(caseId: string) {
  return useQuery({
    queryKey: overviewKey(caseId),
    queryFn: async () => {
      const { data, error, response } = await caseApi.GET('/api/cases/{caseId}/overview', {
        params: { path: { caseId } },
        headers: INLINE_ERRORS,
      });
      if (error || !data?.data) {
        throw new AppError(error?.message || 'The case could not be loaded.', response.status);
      }
      return data.data;
    },
    retry: (count, err) => !(err instanceof AppError && err.status < 500) && count < 2,
  });
}

export function useAddJournalEntry(caseId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body: NewJournalEntry) => {
      const { data, error, response } = await caseApi.POST('/api/cases/{caseId}/journal', {
        params: { path: { caseId } },
        body,
        headers: INLINE_ERRORS,
      });
      if (error || !data?.data) {
        throw new AppError(error?.message || 'The entry was not saved.', response.status);
      }
      return data.data;
    },
    // The new entry is shown only once the server returns it.
    onSuccess: () => queryClient.invalidateQueries({ queryKey: overviewKey(caseId) }),
  });
}
