import type { Finding } from '@/components/graph/explainability-panel';
import type { CaseGraph } from '@/features/graph/api/use-case-graph';
import { istDay } from '@/lib/ist';
import { rupees } from './model';
import type { CaseChartData, ChartLink, ChartNode } from './types';

export type ChartFinding = Finding & { sources: CaseChartData['evidence'] };

export interface Picked {
    node?: ChartNode;
    link?: ChartLink;
}

/** The kinds of line a possible link is worked out from. */
const TIES = new Set<ChartLink['kind']>(['seen-with', 'association']);

const OUTLIER = {
    z_score: 'Z-score',
    iqr: '1.5 times the interquartile range',
    both: 'Z-score and interquartile range',
};
const COMPARED = {
    account: 'against the earlier transfers on the same account',
    case: 'against the other transfers on this case',
};

/** Why the analysis says what it says about the picked box or line, down to the files. */
export function findingsFor({ node, link }: Picked, chart: CaseChartData, graph: CaseGraph): ChartFinding[] {
    const predictions = graph.predictions.status === 'ready' ? graph.predictions.data : [];
    const centrality = graph.centrality.status === 'ready' ? graph.centrality.data : [];
    const communities = graph.communities.status === 'ready' ? graph.communities.data : [];
    const anomalies = graph.anomalies.status === 'ready' ? graph.anomalies.data.transactionAnomalies : [];

    const files = (ids: string[]) => chart.evidence.filter((file) => ids.includes(file.id));
    const nameOf = (id: string) => chart.nodes.find((n) => n.id === id)?.label ?? 'a record not shown';
    const tiesOf = (id: string) => chart.links.filter((l) => TIES.has(l.kind) && (l.source === id || l.target === id));
    const otherEnd = (l: ChartLink, id: string) => (l.source === id ? l.target : l.source);

    const unusual = (rows: typeof anomalies): ChartFinding[] =>
        rows.map(({ data, explanation, sourceEvidenceIds }) => {
            return {
                key: `anomaly:${data.transactionId}`,
                heading: `Unusual transfer of ${rupees.format(data.amount)}`,
                method: `${OUTLIER[data.method]}, ${COMPARED[data.comparedWith]}`,
                scores: [
                    ['Date', istDay(data.occurredAt)],
                    ...(data.zScore === null ? [] : [['Z-score', data.zScore.toFixed(2)] as [string, string]]),
                    ['Outside the interquartile range', data.isIqrOutlier ? 'Yes' : 'No'],
                ],
                explanation,
                sources: files(sourceEvidenceIds),
                basis: 'this transfer',
            };
        });

    if (link) {
        const fresh = (chart.newContacts ?? [])
            .filter((c) => c.kind === link.kind && [c.source, c.target].every((id) => id === link.source || id === link.target))
            .map((c): ChartFinding => ({
                key: `new-contact:${link.id}`,
                heading: 'First in touch just before the incident',
                method: 'First record between the two, within 7 days before the incident',
                scores: [
                    ['First record', istDay(c.firstAt)],
                    ['Records up to the incident', String(c.before)],
                ],
                explanation: 'One of them has older records in the files, but none with the other. It is a reason to look, not proof of planning.',
                sources: files(link.evidenceIds),
                basis: 'the records between these two',
            }));
        if (link.kind === 'money') {
            return [...fresh, ...unusual(anomalies.filter(({ data }) => data.fromAccountId === link.source && data.toAccountId === link.target))];
        }
        if (link.kind !== 'predicted') return fresh;
        return predictions
            .filter(({ data }) => data.node1Id === link.source && data.node2Id === link.target)
            .map(({ data, sourceEvidenceIds }) => {
                const near = new Set(tiesOf(data.node1Id).map((l) => otherEnd(l, data.node1Id)));
                const shared = [...new Set(tiesOf(data.node2Id).map((l) => otherEnd(l, data.node2Id)))].filter((id) => near.has(id));
                return {
                    key: `prediction:${link.id}`,
                    heading: 'Possible link, recorded nowhere',
                    method: 'Both are linked to the same others',
                    scores: [
                        ['Shared connections', String(data.commonNeighbors)],
                        ['Who they share', shared.map(nameOf).join(', ') || 'Not on this chart'],
                    ],
                    explanation: 'No file says that these two know each other. It is a question to ask, not an answer.',
                    sources: files(sourceEvidenceIds),
                    basis: 'the lines to the shared connections',
                };
            });
    }

    if (node?.kind === 'account') {
        const busy = graph.anomalies.status === 'ready' ? (graph.anomalies.data.frequencyAnomalies ?? []) : [];
        return [
            ...busy
                .filter(({ data }) => data.accountId === node.id)
                .map(({ data, explanation, sourceEvidenceIds }): ChartFinding => ({
                    key: `busy-day:${data.day}`,
                    heading: `${data.count} transfers in one day`,
                    method: `${OUTLIER[data.method]}, against the ${data.daysCompared} days before`,
                    scores: [
                        ['Date', istDay(data.day)],
                        ['Usual transfers a day', data.usualPerDay.toFixed(1)],
                        ...(data.zScore === null ? [] : [['Z-score', data.zScore.toFixed(2)] as [string, string]]),
                    ],
                    explanation,
                    sources: files(sourceEvidenceIds),
                    basis: 'the transfers of that day',
                })),
            ...unusual(anomalies.filter(({ data }) => data.fromAccountId === node.id || data.toAccountId === node.id)),
        ];
    }
    if (node?.kind !== 'person') return [];

    const basis = 'the calls, transfers and ties of this person';
    return [
        ...centrality
            .filter(({ data }) => data.personId === node.id)
            .map(({ data, sourceEvidenceIds }): ChartFinding => ({
                key: `centrality:${data.algorithm}`,
                heading: 'Links in these files',
                method: 'Counted, not weighed',
                scores: [['Direct ties', String(data.degreeScore)]],
                explanation: 'How many others this person has a call, a transfer or a tie with in the files of this case. It says nothing about the part they played.',
                sources: files(sourceEvidenceIds),
                basis,
            })),
        ...communities
            .filter(({ data }) => data.personId === node.id)
            .map(({ data, sourceEvidenceIds }): ChartFinding => ({
                key: `community:${data.communityId}`,
                heading: 'Group on this case',
                method: 'People with more links among themselves than to others (Louvain)',
                scores: [
                    ['People in it', String(communities.filter((r) => r.data.communityId === data.communityId).length)],
                ],
                explanation: 'Being in a group means only that the records link these people. It does not say that they acted together.',
                sources: files(sourceEvidenceIds),
                basis,
            })),
    ];
}
