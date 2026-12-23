import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query';
import type { RecordSource } from '@/components/record-source';
import { apiClient } from '@/lib/api/client';
import { INLINE_ERRORS } from '@/lib/api/inline-errors';
import { unwrap, type ApiResult } from '@/lib/api/unwrap';

export interface Page<Row> {
  rows: Row[];
  truncated: boolean;
  /** How many were left out because they belong to protected people. */
  hidden?: number;
}
/** `callCount` and `totalCalls` are all records; `smsCount` says how many of them are messages. */
export interface NumberRow { number: string; callCount: number; smsCount?: number }
export interface ContactRow {
  counterparty: string;
  callCount: number;
  smsCount: number;
  callsMade: number;
  callsReceived: number;
  totalDurationS: number;
  nightCallRatio: number;
  firstCall: string;
  lastCall: string;
}
export interface HourCell { hour: number; weekday: number; count: number }
export interface DayEnd { at: string; other: string | null; made: boolean; seconds: number | null; source: RecordSource }
export interface DayRow { day: string; calls: number; first: DayEnd; last: DayEnd }
export interface PlaceRow {
  cellId: string | null;
  lac: string | null;
  lat: number | null;
  lng: number | null;
  address: string | null;
  startTime: string;
  source: RecordSource;
}
export interface BurstRow { windowStart: string; windowEnd: string; callCount: number }
export interface ConferenceRow {
  actor: string;
  anchorTime: string;
  /** Null: a length is not on record. */
  overlaps: boolean | null;
  calls: { number: string; at: string; seconds: number | null; source: RecordSource }[];
}
export interface CircleRow { circle: string; startTime: string; endTime: string; callCount: number; smsCount: number }
export interface SwapRow {
  swapType: 'SIM_SWAP' | 'HANDSET_SWAP';
  imei: string | null;
  imsi: string | null;
  number: string | null;
  firstSeen: string;
  lastSeen: string;
}
export interface CommonRow { number: string; targetCount: number; totalCalls: number; smsCount: number; firstContact: string; lastContact: string }
export interface BetweenRow { firstCall: string | null; lastCall: string | null; callCount: number; firstSource: RecordSource | null; lastSource: RecordSource | null }
export interface PassedOnRow { a: string; b: string; c: string; abCallAt: string; bcCallAt: string; gapMinutes: number; abSource: RecordSource; bcSource: RecordSource }
export interface AtTowerRow { number: string; presenceCount: number; towerIds: string[]; firstSeen: string; lastSeen: string }
export interface CellRow { cellId: string; lac: string | null; records: number; address: string | null; firstSeen: string; lastSeen: string }

export interface CallRow {
  id: string;
  at: string;
  kind: 'call' | 'message' | 'data' | 'other';
  /** Null: the number belongs to a protected person. */
  caller: string | null;
  callee: string | null;
  seconds: number | null;
  cellId: string | null;
  lac: string | null;
  imei: string | null;
  circle: string | null;
  source: RecordSource;
}
export interface CallPage { rows: CallRow[]; total: number; page: number; pageSize: number }

const isPage = (value: { rows?: unknown }) => Array.isArray(value.rows);

function useList<Row>(caseId: string, name: 'numbers' | 'cells') {
  return useQuery({
    queryKey: ['cdr', caseId, name],
    enabled: Boolean(caseId),
    queryFn: async () =>
      unwrap<Page<Row>>((await apiClient.GET(`/api/cases/{caseId}/cdr/${name}`, { params: { path: { caseId } }, headers: INLINE_ERRORS })) as ApiResult, isPage),
    retry: false,
  });
}
export const useCaseNumbers = (caseId: string) => useList<NumberRow>(caseId, 'numbers');
export const useCells = (caseId: string) => useList<CellRow>(caseId, 'cells');

/** One analysis. Without a body nothing is asked for yet. */
export function useAnalysis<Row, Data = Page<Row>>(caseId: string, name: string, body: Record<string, unknown> | null, pick: (data: Data) => Page<Row> = (data) => data as Page<Row>) {
  return useQuery({
    queryKey: ['cdr', caseId, name, body],
    enabled: body !== null,
    queryFn: async () => {
      const result = (await apiClient.POST(`/api/cases/{caseId}/cdr/${name}`, { params: { path: { caseId } }, body, headers: INLINE_ERRORS })) as ApiResult;
      return pick(unwrap<Data>(result, (data) => isPage(pick(data) ?? {})));
    },
    retry: false,
  });
}

export function useCalls(caseId: string, query: Record<string, string>) {
  return useQuery({
    queryKey: ['cdr', caseId, 'calls', query],
    queryFn: async () => {
      const result = (await apiClient.GET('/api/cases/{caseId}/cdr/calls', { params: { path: { caseId }, query }, headers: INLINE_ERRORS })) as ApiResult;
      return unwrap<CallPage>(result, isPage);
    },
    placeholderData: keepPreviousData,
    retry: false,
  });
}

export interface TowerImport { upserted: number; invalid: number; kept: number }

export function useTowerImport(caseId: string) {
  return useMutation({
    /** The list goes in pieces, since the server takes one megabyte at a time. */
    mutationFn: async (pieces: string[]) => {
      const sum: TowerImport = { upserted: 0, invalid: 0, kept: 0 };
      for (const csv of pieces) {
        const result = (await apiClient.POST('/api/cases/{caseId}/cdr/towers/import', { params: { path: { caseId } }, body: { csv }, headers: INLINE_ERRORS })) as ApiResult;
        const part = unwrap<TowerImport>(result, (answer) => typeof answer.upserted === 'number');
        sum.upserted += part.upserted;
        sum.invalid += part.invalid;
        sum.kept += part.kept ?? 0;
      }
      return sum;
    },
  });
}
