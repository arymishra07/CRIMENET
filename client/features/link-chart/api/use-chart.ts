import { useQuery } from '@tanstack/react-query';
import { apiClient } from '@/lib/api/client';
import { INLINE_ERRORS } from '@/lib/api/inline-errors';
import { unwrap } from '@/lib/api/unwrap';
import { unidentified } from '@/features/people/lib/identity';
import type { CaseChartData } from '../types';

const isChart = (value: unknown): value is CaseChartData => {
    const chart = value as CaseChartData | undefined;
    return Array.isArray(chart?.nodes) && Array.isArray(chart?.links) && Array.isArray(chart?.evidence);
};

/** The server labels every nameless person alike, which makes two of them look like one. */
const nameTheNameless = (chart: CaseChartData): CaseChartData => ({
    ...chart,
    nodes: chart.nodes.map((node) =>
        node.kind === 'person' && !node.protected && node.label === 'Unnamed person'
            ? { ...node, label: unidentified(node.id) }
            : node,
    ),
});

export function useChart(caseId: string) {
    return useQuery({
        queryKey: ['graph', caseId, 'chart'],
        queryFn: async () =>
            unwrap<CaseChartData>(
                await apiClient.GET('/api/graph/{caseId}/chart', { params: { path: { caseId } }, headers: INLINE_ERRORS }),
                isChart,
            ),
        select: nameTheNameless,
        retry: false,
    });
}
