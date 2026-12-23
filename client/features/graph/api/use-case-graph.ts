import { useQuery } from '@tanstack/react-query';
import { apiClient } from '@/lib/api/client';
import { AppError } from '@/lib/api/error';
import { INLINE_ERRORS } from '@/lib/api/inline-errors';

export interface Explained<T> {
  data: T;
  explanation: string;
  algorithm: string;
  score: number | null;
  /** The files whose records went into it. */
  sourceEvidenceIds: string[];
}
export type CentralityRow = Explained<{
  personId: string;
  fullName: string | null;
  score: number;
  algorithm: 'degree' | 'betweenness' | 'eigenvector' | 'pagerank';
  degreeScore: number;
  betweennessScore: number;
  eigenvectorScore: number;
}>;
export type CommunityRow = Explained<{ personId: string; fullName: string | null; communityId: number; modularity: number }>;
export type PredictionRow = Explained<{
  node1Id: string;
  node1Name: string | null;
  node2Id: string;
  node2Name: string | null;
  commonNeighbors: number;
  jaccardScore: number;
  adamicAdarScore: number;
}>;
export type AnomalyRow = Explained<{
  transactionId: string;
  fromAccountId: string | null;
  toAccountId: string | null;
  amount: number;
  occurredAt: string;
  zScore: number | null;
  isIqrOutlier: boolean;
  method: 'z_score' | 'iqr' | 'both';
  comparedWith: 'account' | 'case';
}>;
export type BusyDayRow = Explained<{
  accountId: string;
  /** The day in India, as YYYY-MM-DD. */
  day: string;
  count: number;
  usualPerDay: number;
  daysCompared: number;
  zScore: number | null;
  isIqrOutlier: boolean;
  method: 'z_score' | 'iqr' | 'both';
}>;

export type Dataset<T> = { retry: () => void } & (
  | { status: 'loading' }
  | { status: 'computing' }
  | { status: 'error'; message: string }
  | { status: 'ready'; data: T }
);

/** How often to ask again while the server is still computing. */
const RECHECK_MS = 15_000;

interface ApiResult {
  data?: { data?: unknown };
  error?: { message?: string };
  response?: { status?: number };
}

function useDataset<T>(caseId: string, name: string, isValid: (value: unknown) => boolean): Dataset<T> {
  const query = useQuery({
    queryKey: ['graph', caseId, name],
    queryFn: async (): Promise<{ computing: true } | { computing: false; data: T }> => {
      const result = (await apiClient.GET(`/api/graph/{caseId}/${name}`, {
        params: { path: { caseId } },
        headers: INLINE_ERRORS,
      })) as ApiResult;
      const status = result.response?.status ?? 0;
      if (result.error) throw new AppError(result.error.message ?? 'The request failed.', status);
      const value = result.data?.data;
      if (status === 202 || (value as { status?: string } | undefined)?.status === 'computing') {
        return { computing: true };
      }
      if (!isValid(value)) throw new AppError('The server sent an unexpected response.', status);
      return { computing: false, data: value as T };
    },
    retry: false,
    refetchInterval: (current) => (current.state.data?.computing ? RECHECK_MS : false),
  });

  const retry = () => void query.refetch();
  if (query.error) return { status: 'error', message: query.error.message, retry };
  if (!query.data) return { status: 'loading', retry };
  if (query.data.computing) return { status: 'computing', retry };
  return { status: 'ready', data: query.data.data, retry };
}

const isList = (value: unknown) => Array.isArray(value);

export function useCaseGraph(caseId: string) {
  return {
    centrality: useDataset<CentralityRow[]>(caseId, 'centrality', isList),
    communities: useDataset<CommunityRow[]>(caseId, 'communities', isList),
    predictions: useDataset<PredictionRow[]>(caseId, 'link-predictions', isList),
    anomalies: useDataset<{ transactionAnomalies: AnomalyRow[]; frequencyAnomalies?: BusyDayRow[] }>(caseId, 'anomalies', (v) =>
      isList((v as { transactionAnomalies?: unknown } | undefined)?.transactionAnomalies),
    ),
  };
}

export type CaseGraph = ReturnType<typeof useCaseGraph>;

export const DATASET_LABELS: Record<keyof CaseGraph, string> = {
  centrality: 'Links of each person',
  communities: 'Communities',
  predictions: 'Possible links',
  anomalies: 'Unusual transactions',
};
