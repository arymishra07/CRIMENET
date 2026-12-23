import { useMutation, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '@/lib/api/client';
import { INLINE_ERRORS } from '@/lib/api/inline-errors';
import { unwrap, type ApiResult } from '@/lib/api/unwrap';

export type ImportType = 'CDR' | 'BANK_STATEMENT';
/** Logical field to the column it is read from. */
export type Mapping = Record<string, string>;
export type DateOrder = 'DMY' | 'MDY';
export type FirstNumber = 'CALLER' | 'SUBSCRIBER';

/** What the officer says about the table where the server cannot tell, or was wrong. */
export interface TableChoices {
  /** Place of the sheet in the workbook, from 0. */
  sheet?: number;
  /** 0: the table has no headings. */
  headingRow?: number;
  dateOrder?: DateOrder;
  firstNumber?: FirstNumber;
}

export interface RefusedRow { rowNumber: number; page?: number; sheet?: string; errors: string[] }
export interface RefusalReason { reason: string; rows: number }

export interface TableDetails {
  accountNumber?: string;
  ifsc?: string;
  bankName?: string;
  holderName?: string;
  phone?: string;
  from?: string;
  to?: string;
}

export interface TableView {
  sheets: { name: string; hidden: boolean; rows: number | null }[];
  sheet: number;
  /** Null: no row looks like the headings. */
  headingRow: number | null;
  headingPage?: number;
  rowsAbove: number;
  above: string[];
  details: TableDetails;
  firstRows: { row: number; page?: number; cells: string[] }[];
  notes: string[];
  /** False: only the first part of a long table was looked at. */
  complete: boolean;
}

export interface ImportPreview {
  fileType: ImportType;
  profileMatch: { needsMapping: boolean; suggestedMapping: Mapping };
  table: TableView;
  columns: { key: string; label: string; samples: string[] }[];
  /** `swapped`: Excel has probably taken days for months when the file was opened in it. */
  dates: { order: DateOrder; question: 'MONTH_FIRST' | 'MIXED' | null; example: string | null; swapped: boolean };
  firstNumber?: FirstNumber;
  stats: {
    totalRows: number;
    validRows: number;
    errorRows: number;
    previewRows: Record<string, unknown>[];
    errors: RefusedRow[];
    reasons: RefusalReason[];
    warnings: { warning: string; rows: number }[];
  };
}

export interface HolderAccount {
  accountNumber: string;
  ifsc: string;
  bankName: string;
  holderName?: string;
}

export interface ImportedPart { sheet: string; headingRow: number; rowsAbove: number; inserted: number; skipped: number; refusedRows: number; reasons?: RefusalReason[] }

/** What an import did. It is kept with the file; what older imports left has only the first three. */
export interface ImportOutcome {
  inserted: number;
  skipped: number;
  /** The first refused rows of every sheet. */
  errorRows: RefusedRow[];
  /** Every sheet that was taken in, the last import last. */
  parts?: ImportedPart[];
  /** Sheets with rows in them that nobody has imported. */
  otherSheets?: string[];
  /** The program took the rows in, because nothing about the table was open. */
  byItself?: boolean;
}

interface PreviewBody extends TableChoices { sourceType: ImportType; mapping?: Mapping; country?: string }

export function useImportPreview(fileId: string) {
  return useMutation({
    mutationFn: async (body: PreviewBody) => {
      const result = (await apiClient.POST('/api/evidence/{id}/import/preview', {
        params: { path: { id: fileId } },
        body,
        headers: INLINE_ERRORS,
      })) as ApiResult;
      return unwrap<ImportPreview>(result, (value) => Boolean(value.stats && value.profileMatch && value.table));
    },
  });
}

export function useImportCommit(caseId: string, fileId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body: PreviewBody & { mapping: Mapping; holderAccount?: HolderAccount }) => {
      const result = (await apiClient.POST('/api/evidence/{id}/import/commit', {
        params: { path: { id: fileId } },
        body,
        headers: INLINE_ERRORS,
      })) as ApiResult;
      return unwrap<ImportOutcome>(result, (value) => typeof value.inserted === 'number');
    },
    onSuccess: () => Promise.all([['evidence', caseId], ['evidence-file', fileId]].map((queryKey) => queryClient.invalidateQueries({ queryKey }))),
  });
}
