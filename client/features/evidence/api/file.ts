import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '@/lib/api/client';
import { INLINE_ERRORS } from '@/lib/api/inline-errors';
import { unwrap, type ApiResult } from '@/lib/api/unwrap';
import { AppError } from '@/lib/api/error';
import type { paths } from '@/lib/api/generated-types';
import type { ScanState, SourceType } from './evidence';
import type { ImportOutcome } from './import';
import type { TextCheck } from './text-check';
import type { WhatFile } from './what-file';

type DetailAnswer = paths['/api/evidence/{id}']['get']['responses'][200]['content']['application/json']['data'];
/** The signatures of a PDF, each question answered by itself. */
export type SignatureCheck = NonNullable<DetailAnswer['signatureCheck']>;
/** Where the file lies, from receipt to the copy that is read, and when each was last compared. */
export type HowKept = NonNullable<DetailAnswer['howKept']>;

export interface EvidenceDetail {
  evidence: {
    id: string;
    originalFileName: string;
    detectedMimeType: string | null;
    processingStatus: string;
    scanState?: ScanState;
    /** What looked at the file. A stand-in says that it is one. */
    scanEngine?: string | null;
    locked?: boolean;
    /** Left out when the file is read under an access grant. */
    what?: WhatFile;
    /** Changed without the application; locked until two people have looked. */
    changedOutsideAt?: string | null;
    caseId?: string;
    sha256Hash: string;
    sizeBytes: string | number;
    uploadedAt: string;
    origin?: 'UPLOAD' | 'CHAT' | 'BULK';
    uploadedById?: string | null;
    sha512Hash?: string;
    ledgerTxId?: string | null;
    ledgerState?: 'PENDING' | 'RECORDED' | 'FAILED' | 'CONFLICT';
    sourceType?: SourceType | null;
    suggestedSourceType?: SourceType | null;
    /** What was taken in from its table. */
    importSummary?: ImportOutcome | null;
    /** A table that was found in a PDF or a text file, and what it looks like. */
    foundTable?: string | null;
    artifacts?: { id: string; kind: string; sha256: string; tool: string; toolVersion: string; createdAt: string }[];
  };
  /** `locator` is null when it is not known where in the file the value stands. */
  entities: { id: string; label: string; text: string; locator?: { page: number } | null }[];
  signatureCheck?: SignatureCheck | null;
  /** Null when the file's text was never compared with its pages. */
  textCheck?: TextCheck | null;
  /** Left out when the file is read under an access grant. */
  howKept?: HowKept;
  /** What was not read of the file, in sentences. */
  readingNotes?: string[];
  /** A PDF that opens only with a password. */
  needsPassword?: boolean;
}

export interface ProcessingStep {
  id: string;
  stage: string;
  status: string;
  error: string | null;
  /** Only for the reading of pages. */
  progress?: { done: number; total: number } | null;
}

export interface IntegrityCheck {
  stored: string;
  ledger: string;
  /** The copy that is used for reading. */
  working?: string;
  copies?: { id: string; kind: string; stored: string }[];
}

export function useEvidenceDetail(id: string) {
  return useQuery({
    queryKey: ['evidence-file', id],
    queryFn: async () => {
      const result = (await apiClient.GET('/api/evidence/{id}', {
        params: { path: { id } },
        headers: INLINE_ERRORS,
      })) as ApiResult;
      return unwrap<EvidenceDetail>(result, (value) => Boolean(value.evidence) && Array.isArray(value.entities));
    },
    retry: false,
  });
}

export function useProcessingSteps(id: string) {
  return useQuery({
    queryKey: ['evidence-steps', id],
    queryFn: async () => {
      const result = (await apiClient.GET('/api/evidence/{id}/timeline', {
        params: { path: { id } },
        headers: INLINE_ERRORS,
      })) as ApiResult;
      return unwrap<{ timeline: ProcessingStep[] }>(result, (value) => Array.isArray(value.timeline)).timeline;
    },
    retry: false,
    refetchInterval: ({ state }) => (state.data?.some((step) => step.status === 'RUNNING') ? 5_000 : false),
  });
}

/** Asks for a virus scan of a file that none has cleared yet. */
export function useVirusScan(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const result = (await apiClient.POST('/api/evidence/{id}/scan', {
        params: { path: { id } },
        body: {},
        headers: INLINE_ERRORS,
      })) as ApiResult;
      return unwrap<{ scanState: ScanState }>(result, (value) => typeof value.scanState === 'string').scanState;
    },
    onSuccess: () =>
      Promise.all([['evidence-file', id], ['evidence-steps', id], ['evidence']].map((queryKey) => queryClient.invalidateQueries({ queryKey }))),
  });
}

/** Asks for the file to be read once more from the start, for example after a missing service was started. */
export function useReadAgain(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const result = (await apiClient.POST('/api/evidence/{id}/reprocess', {
        params: { path: { id } },
        body: {},
        headers: INLINE_ERRORS,
      })) as ApiResult;
      return unwrap<{ evidenceId: string }>(result, (value) => typeof value.evidenceId === 'string').evidenceId;
    },
    onSuccess: () =>
      Promise.all([['evidence-file', id], ['evidence-steps', id], ['evidence']].map((queryKey) => queryClient.invalidateQueries({ queryKey }))),
  });
}

/** Opens a PDF that is locked. The password goes to the server once and is kept nowhere, here as little as there. */
export function useUnlock(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    // Nothing of a finished request stays in memory.
    gcTime: 0,
    mutationFn: async (password: string) => {
      const result = (await apiClient.POST('/api/evidence/{id}/unlock', {
        params: { path: { id } },
        body: { password },
        headers: INLINE_ERRORS,
      })) as ApiResult;
      return unwrap<{ evidenceId: string }>(result, (value) => typeof value.evidenceId === 'string').evidenceId;
    },
    onSuccess: () => Promise.all([['evidence-steps', id], ['evidence']].map((queryKey) => queryClient.invalidateQueries({ queryKey }))),
  });
}

export function useIntegrityCheck(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const result = (await apiClient.POST('/api/evidence/{id}/verify', {
        params: { path: { id } },
        body: {},
        headers: INLINE_ERRORS,
      })) as ApiResult;
      return unwrap<IntegrityCheck>(result, (value) => typeof value.stored === 'string' && typeof value.ledger === 'string');
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['evidence-file', id] }),
  });
}

/** What the ledger holds for this file. No `seq` means it holds nothing. */
export interface LedgerRecord {
  verified: boolean;
  seq?: number;
  entryHash?: string;
}

export function useLedgerRecord(id: string, sha256: string) {
  return useMutation({
    mutationFn: async () => {
      const result = (await apiClient.POST('/api/ledger/verify-hash', {
        body: { resourceType: 'EvidenceFile', resourceId: id, payloadHash: sha256 },
        headers: INLINE_ERRORS,
      })) as ApiResult;
      return unwrap<LedgerRecord>(result, (value) => typeof value.verified === 'boolean');
    },
  });
}

type Tile = { data?: Blob; error?: unknown; response: { status: number } };

/** One watermarked page as an image. Each view asks for its own single-use token. An FIR without a case has its own address. */
export function usePageImage(id: string, waiting = false) {
  return useMutation({
    mutationFn: async (page: number) => {
      let totalPages: number | null = null;
      let tile: Tile;
      if (waiting) {
        tile = (await apiClient.GET('/api/fir-intakes/{id}/pages/{page}', { params: { path: { id, page: String(page) } }, headers: INLINE_ERRORS, parseAs: 'blob' })) as Tile;
      } else {
        const session = (await apiClient.GET('/api/evidence/{id}/viewer-session', {
          params: { path: { id } },
          headers: INLINE_ERRORS,
        })) as ApiResult;
        const viewer = unwrap<{ tokenId: string; totalPages?: number | null }>(session, (value) => Boolean(value.tokenId));
        totalPages = viewer.totalPages ?? null;
        tile = (await apiClient.GET('/api/evidence/{id}/tile/{page}', {
          params: { path: { id, page: String(page) }, query: { token: viewer.tokenId } },
          headers: INLINE_ERRORS,
          parseAs: 'blob',
        })) as Tile;
      }
      if (tile.error || !tile.data) {
        // The server says why, such as a page that the file does not have.
        const reason = (tile.error as { message?: string } | undefined)?.message;
        throw new AppError(reason ?? 'This page could not be shown.', tile.response.status);
      }
      return { page, image: tile.data, totalPages };
    },
  });
}
