import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '@/lib/api/client';
import type { Collection } from './file-times';
import type { FirAnswer } from './fir';
import type { EvidenceItem } from '../components/vault/vault-grid';
import { mayProve, type WhatFile } from './what-file';

export const SOURCE_TYPES = ['FIR', 'CDR', 'BANK_STATEMENT', 'SURVEILLANCE', 'SOCIAL_MEDIA', 'CRIMINAL_DB', 'PHOTO'] as const;
export type SourceType = (typeof SOURCE_TYPES)[number];

export const SOURCE_LABEL: Record<SourceType, string> = {
  FIR: 'FIR',
  CDR: 'Call records',
  BANK_STATEMENT: 'Bank statement',
  SURVEILLANCE: 'Surveillance report',
  SOCIAL_MEDIA: 'Social media',
  CRIMINAL_DB: 'Criminal database record',
  PHOTO: 'Photo',
};

/** The server lists the newest files of a case only, this many unless more are asked for. */
const LISTED = 50;
/** The most it lists. */
export const ALL_FILES = 500;

interface EvidenceRow {
  id: string;
  originalFileName: string;
  detectedMimeType?: string | null;
  declaredMimeType?: string | null;
  processingStatus: string;
  classification?: string | null;
  uploadedAt: string;
  sourceType?: string | null;
  /** What the server read the file to be; nobody has confirmed it. */
  suggestedSourceType?: SourceType | null;
  importSummary?: unknown;
  /** A table that was found in a PDF or a text file, and what it looks like. */
  foundTable?: string | null;
  scanState?: ScanState;
  /** The server does not open the file until a virus scan has cleared it. */
  locked?: boolean;
  what?: WhatFile;
}

export type ScanState = 'PENDING_SCAN' | 'CLEAN' | 'QUARANTINED' | 'SCAN_UNAVAILABLE' | 'TOO_LARGE_FOR_SCANNER' | 'ERROR';

export interface PendingImport {
  id: string;
  title: string;
  /** What the officer said the file holds at upload, when it is something that can be imported. */
  importType: 'CDR' | 'BANK_STATEMENT' | null;
  /** What the server read it to be, when the officer has said nothing. */
  suggestedType?: 'CDR' | 'BANK_STATEMENT';
}

const TABLE_TYPES = [
  'text/csv',
  'application/vnd.ms-excel',
  'application/vnd.oasis.opendocument.spreadsheet',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
];

type ImportRow = Pick<EvidenceRow, 'id' | 'originalFileName' | 'detectedMimeType' | 'declaredMimeType' | 'processingStatus' | 'sourceType' | 'suggestedSourceType' | 'importSummary' | 'foundTable'>;

/** Null unless the file is a table, or a PDF or text with one in it, that has been processed and not yet imported. */
export function toPendingImport(row: ImportRow): PendingImport | null {
  const isTable = TABLE_TYPES.includes(row.detectedMimeType || row.declaredMimeType || '') && row.processingStatus === 'NEEDS_REVIEW';
  const holdsTable = Boolean(row.foundTable) && ['COMPLETED', 'NEEDS_REVIEW'].includes(row.processingStatus);
  return (isTable || holdsTable) && !row.importSummary ? toImport(row) : null;
}

/** Null when the officer has said that the file is something else. */
export function toImport(row: ImportRow): PendingImport | null {
  const stored = row.sourceType ?? null;
  if (stored !== null && stored !== 'CDR' && stored !== 'BANK_STATEMENT') return null;
  const guess = row.foundTable ?? row.suggestedSourceType;
  const suggestedType = stored === null && (guess === 'CDR' || guess === 'BANK_STATEMENT') ? guess : undefined;
  return { id: row.id, title: row.originalFileName, importType: stored, ...(suggestedType && { suggestedType }) };
}

const WAITING = ['UPLOADED', 'SCANNING', 'QUEUED', 'PROCESSING'];
const CLASSIFICATIONS = ['ROUTINE', 'SENSITIVE', 'RESTRICTED'];

function mediaKind(mime: string): EvidenceItem['sourceType'] {
  if (mime.startsWith('image/')) return 'IMAGE';
  if (mime.startsWith('video/')) return 'VIDEO';
  if (mime.startsWith('audio/')) return 'AUDIO';
  return 'DOCUMENT';
}

export function toEvidenceItem(row: EvidenceRow): EvidenceItem {
  const quarantine = row.processingStatus === 'QUARANTINED' || row.scanState === 'QUARANTINED';
  const status = quarantine ? 'QUARANTINED' : row.locked ? (row.scanState === 'TOO_LARGE_FOR_SCANNER' ? row.scanState : 'WAITING_FOR_VIRUS_SCAN') : row.processingStatus;
  return {
    id: row.id,
    title: row.originalFileName,
    sourceType: mediaKind(row.detectedMimeType || row.declaredMimeType || ''),
    classification: CLASSIFICATIONS.includes(row.classification ?? '') ? (row.classification as EvidenceItem['classification']) : null,
    status:
      status === 'COMPLETED' ? 'success' : status === 'FAILED' || status === 'QUARANTINED' ? 'error' : status === 'NEEDS_REVIEW' || row.locked ? 'warning' : 'info',
    statusLabel: status.replace(/_/g, ' ').toLowerCase(),
    quarantine,
    uploadedAt: row.uploadedAt,
    what: row.what,
  };
}

/** Sums are read from PDF files only, once a scan has cleared them and they were read whole. */
const hasReadablePages = (row: EvidenceRow) =>
  (row.detectedMimeType || row.declaredMimeType) === 'application/pdf' && !row.locked && ['COMPLETED', 'NEEDS_REVIEW'].includes(row.processingStatus);

async function fetchCaseEvidence(caseId: string, limit?: number) {
  const res = (await apiClient.GET('/api/evidence/cases/{caseId}', { params: { path: { caseId }, query: limit ? { limit } : {} } })) as {
    data?: { data?: { items?: EvidenceRow[]; firs?: EvidenceRow[]; total?: number } };
    error?: unknown;
  };
  const evidence = res.data?.data?.items;
  if (res.error || !evidence) throw res.error ?? new Error('No answer');
  const firs = res.data?.data?.firs ?? [];
  const rows = [...evidence, ...firs];
  return {
    rows,
    items: evidence.map(toEvidenceItem),
    /** Files of the case that are not among `items`. */
    unlisted: Math.max(0, (res.data?.data?.total ?? 0) - evidence.length),
    /** What is an FIR or looks like one. It is no evidence and never among `items`. */
    firs: firs.map(toEvidenceItem),
    papers: evidence.filter(hasReadablePages).filter(mayProve).map(toEvidenceItem),
    pendingImports: rows.map(toPendingImport).filter((file) => file !== null),
  };
}

export function useCaseEvidence(caseId: string, limit?: number) {
  return useQuery({
    queryKey: ['evidence', caseId, ...(limit ? [limit] : [])],
    queryFn: () => fetchCaseEvidence(caseId, limit),
    // The shorter list stays in view while the longer one of the same case is fetched.
    placeholderData: (previous, query) => (query?.queryKey[1] === caseId ? previous : undefined),
    // Keep asking while any file is still being processed.
    refetchInterval: (query) => ([...(query.state.data?.items ?? []), ...(query.state.data?.firs ?? [])].some((item) => WAITING.some((s) => s.toLowerCase() === item.statusLabel)) ? 3000 : false),
  });
}

interface UploadAnswer {
  results?: { fileName: string; evidenceFileId: string; status: string; locked?: boolean; sourceType?: SourceType | null; firNote?: string | null }[];
  errors?: { fileName?: string; error: string }[];
}

export interface Uploaded {
  evidenceFileId: string;
  status: string;
  /** Kept, but not opened or read until a virus scan has cleared it. */
  locked: boolean;
  /** The type now on record for the file. */
  sourceType: SourceType | null;
  suggestedSourceType: SourceType | null;
  /** The case already held this file, so nothing new was added. */
  duplicate: boolean;
  /** What to know when the answer to "Is this an FIR?" is not what the case had on record. */
  firNote: string | null;
}

/** One request per file, so each file gets its own answer. Throws unless the server accepted it. */
export function useUploadEvidence(caseId: string) {
  const queryClient = useQueryClient();
  const queryKey = ['evidence', caseId];
  return useMutation({
    mutationFn: async ({ file, sourceType, collection, firAnswer }: {
      file: File; sourceType?: string; collection?: Collection | null; firAnswer?: FirAnswer['answer'];
    }): Promise<Uploaded> => {
      // The server answers a repeat upload with the file it already has, so note what is there first.
      const before = await queryClient
        .ensureQueryData({ queryKey, queryFn: () => fetchCaseEvidence(caseId) })
        .catch(() => null);
      const res = (await apiClient.POST('/api/evidence/cases/{caseId}', {
        params: { path: { caseId }, query: sourceType ? { sourceType } : {} },
        body: { file: file as unknown as string },
        bodySerializer: () => {
          const form = new FormData();
          // The server takes both for the file that follows.
          if (collection) form.append('collection', JSON.stringify(collection));
          if (firAnswer) form.append('firAnswer', firAnswer);
          form.append('file', file);
          return form;
        },
      })) as { data?: { data?: UploadAnswer }; error?: { message?: string } };
      const accepted = res.data?.data?.results?.[0];
      if (res.error || !accepted) {
        throw new Error(res.data?.data?.errors?.[0]?.error || res.error?.message || 'The server did not accept the file.');
      }
      const id = accepted.evidenceFileId;
      const after = await fetchCaseEvidence(caseId).catch(() => null);
      if (after) queryClient.setQueryData(queryKey, after);
      const row = after?.rows.find((r) => r.id === id);
      return {
        evidenceFileId: id,
        status: accepted.status,
        locked: accepted.locked ?? false,
        sourceType: accepted.sourceType ?? row?.sourceType as SourceType | null ?? null,
        suggestedSourceType: row?.suggestedSourceType ?? null,
        // A new file is always among the newest, so one missing from a full list is an old one.
        duplicate:
          Boolean(before?.rows.some((r) => r.id === id)) ||
          Boolean(after && after.rows.length >= LISTED && !row),
        firNote: accepted.firNote ?? null,
      };
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey }),
  });
}
