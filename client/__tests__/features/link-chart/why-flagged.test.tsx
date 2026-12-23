import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CaseGraph } from '@/features/graph/api/use-case-graph';
import { ChartInspector, type InspectorProps } from '@/features/link-chart/components/chart-inspector';
import { findingsFor } from '@/features/link-chart/findings';
import type { CaseChartData, ChartLink, ChartNode } from '@/features/link-chart/types';

const node = (id: string, label: string, kind: ChartNode['kind'] = 'person'): ChartNode => ({ id, label, kind, detail: null, protected: false });
const tie = (source: string, target: string, file: string): ChartLink => ({
  id: `seen-with:${source}>${target}`, source, target, kind: 'seen-with', note: null, confirmed: true, evidenceIds: [file], events: [],
});
const guess: ChartLink = { id: 'predicted:a>b', source: 'a', target: 'b', kind: 'predicted', note: null, confirmed: false, evidenceIds: [], events: [] };
const transfer: ChartLink = {
  id: 'money:x>y', source: 'x', target: 'y', kind: 'money', note: null, confirmed: true, evidenceIds: ['f3', 'f4'],
  events: [
    { at: '2026-01-05T00:00:00.000Z', evidenceId: 'f3', amount: 900000 },
    { at: '2026-01-06T00:00:00.000Z', evidenceId: 'f4', amount: 100 },
  ],
};

const chart: CaseChartData = {
  nodes: [node('a', 'Asha'), node('b', 'Bilal'), node('c', 'Charu'), node('x', '1111', 'account'), node('y', '2222', 'account')],
  links: [tie('a', 'c', 'f1'), tie('b', 'c', 'f2'), guess, transfer],
  evidence: ['f1', 'f2', 'f3', 'f4'].map((id) => ({ id, fileName: `${id}.pdf`, uploadedAt: '2026-01-07T00:00:00Z' })),
  truncated: false,
  undrawable: 0,
};

const ready = <T,>(data: T) => ({ status: 'ready' as const, data, retry: vi.fn() });
const graph: CaseGraph = {
  centrality: ready([{ data: { personId: 'c', fullName: 'Charu', score: 0.42, algorithm: 'pagerank', degreeScore: 2, betweennessScore: 1, eigenvectorScore: 0.7 }, explanation: 'PageRank of 0.420.', algorithm: 'pagerank', score: 0.42, sourceEvidenceIds: ['f4'] }]),
  communities: ready([]),
  predictions: ready([{ data: { node1Id: 'a', node1Name: 'Asha', node2Id: 'b', node2Name: 'Bilal', commonNeighbors: 1, jaccardScore: 1, adamicAdarScore: 1.44 }, explanation: 'One shared connection.', algorithm: 'jaccard_adamic_adar', score: 1, sourceEvidenceIds: ['f1', 'f2'] }]),
  anomalies: ready({
    transactionAnomalies: [{ data: { transactionId: 't1', fromAccountId: 'x', toAccountId: 'y', amount: 900000, occurredAt: '2026-01-05T00:00:00.000Z', zScore: 4.2, isIqrOutlier: true, method: 'both', comparedWith: 'account' }, explanation: 'Far above the rest.', algorithm: 'both', score: 4.2, sourceEvidenceIds: ['f3'] }],
  }),
};

const base: InspectorProps = {
  view: { nodes: chart.nodes, links: chart.links }, evidence: chart.evidence, pickedNode: null, pickedLink: null,
  focused: false, pathFrom: null, path: null, onPickNode: vi.fn(), onPickLink: vi.fn(), onFocus: vi.fn(),
  onShowAll: vi.fn(), onPathFrom: vi.fn(), onOpenFile: vi.fn(),
};
const why = () => screen.getByRole('region', { name: 'Why is this flagged?' });

afterEach(cleanup);

describe('why is this flagged', () => {
  it('gives a suggested line who is shared and the files behind the shared ties, and no score', () => {
    render(<ChartInspector {...base} pickedLink={guess.id} findings={findingsFor({ link: guess }, chart, graph)} />);
    expect(why()).toHaveTextContent('Both are linked to the same others');
    expect(why()).toHaveTextContent('No file says that these two know each other');
    expect(why()).not.toHaveTextContent(/1\.44|Jaccard|Adamic/);
    expect(why()).toHaveTextContent('Charu');
    fireEvent.click(within(why()).getByRole('button', { name: 'f2.pdf' }));
    expect(base.onOpenFile).toHaveBeenCalledWith(chart.evidence[1]);
    expect(within(why()).getByRole('button', { name: 'f1.pdf' })).toBeInTheDocument();
  });

  it('gives an unusual transfer only the file that recorded it', () => {
    render(<ChartInspector {...base} pickedLink={transfer.id} findings={findingsFor({ link: transfer }, chart, graph)} />);
    expect(why()).toHaveTextContent('Z-score and interquartile range');
    expect(why()).toHaveTextContent('4.20');
    expect(within(why()).getByRole('button', { name: 'f3.pdf' })).toBeInTheDocument();
    expect(within(why()).queryByRole('button', { name: 'f4.pdf' })).not.toBeInTheDocument();
  });

  it('says that two were first in touch just before the incident, on a line drawn either way', () => {
    const fresh = { ...chart, newContacts: [{ kind: 'money' as const, source: 'y', target: 'x', firstAt: '2026-01-05T00:00:00Z', before: 2 }] };
    const quiet = { ...graph, anomalies: ready({ transactionAnomalies: [] }) };
    render(<ChartInspector {...base} pickedLink={transfer.id} findings={findingsFor({ link: transfer }, fresh, quiet)} />);
    expect(why()).toHaveTextContent('First in touch just before the incident');
    expect(why()).toHaveTextContent('5 Jan 2026');
    expect(within(why()).getByRole('button', { name: 'f3.pdf' })).toBeInTheDocument();
  });

  it('explains a busy day on an account, with the file of that day', () => {
    const busy = { data: { accountId: 'x', day: '2026-01-05', count: 9, usualPerDay: 0.3, daysCompared: 30, zScore: 12, isIqrOutlier: true, method: 'both' as const }, explanation: '9 transfers on one account.', algorithm: 'both', score: 12, sourceEvidenceIds: ['f3'] };
    const day = { ...graph, anomalies: ready({ transactionAnomalies: [], frequencyAnomalies: [busy] }) };
    const node = chart.nodes.find((n) => n.id === 'x')!;
    render(<ChartInspector {...base} pickedNode="x" findings={findingsFor({ node }, chart, day)} />);
    expect(why()).toHaveTextContent('9 transfers in one day');
    expect(why()).toHaveTextContent('against the 30 days before');
    expect(within(why()).getByRole('button', { name: 'f3.pdf' })).toBeInTheDocument();
  });

  it('says how many a person is linked to, and gives no score', () => {
    render(<ChartInspector {...base} pickedNode="c" findings={findingsFor({ node: chart.nodes[2] }, chart, graph)} />);
    expect(why()).toHaveTextContent('Links in these files');
    expect(why()).toHaveTextContent('Direct ties2');
    expect(why()).not.toHaveTextContent(/0\.42|PageRank|influence|central/i);
    // The file the server names, though no tie on the chart is read from it.
    expect(within(why()).getByRole('button', { name: 'f4.pdf' })).toBeInTheDocument();
    expect(within(why()).queryByRole('button', { name: 'f1.pdf' })).not.toBeInTheDocument();
  });

  it('is absent where the analysis said nothing', () => {
    render(<ChartInspector {...base} pickedNode="a" findings={findingsFor({ node: chart.nodes[0] }, chart, graph)} />);
    expect(screen.queryByRole('region', { name: 'Why is this flagged?' })).not.toBeInTheDocument();
  });
});
