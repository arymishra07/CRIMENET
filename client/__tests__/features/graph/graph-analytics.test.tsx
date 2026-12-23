import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { GraphAnalytics } from '@/features/graph/components/analytics/graph-analytics';
import type { CaseGraph } from '@/features/graph/api/use-case-graph';

const member = (personId: string, communityId: number) => ({
  data: { personId, fullName: personId, communityId },
  explanation: `${personId} is in group ${communityId}`,
});

describe('GraphAnalytics', () => {
  it('counts communities, not the people in them', () => {
    const graph = {
      centrality: { status: 'ready', data: [] },
      communities: { status: 'ready', data: [member('a', 1), member('b', 1), member('c', 1), member('d', 2)] },
      predictions: { status: 'ready', data: [] },
      anomalies: { status: 'ready', data: { transactionAnomalies: [] } },
    } as unknown as CaseGraph;
    render(<GraphAnalytics graph={graph} />);
    expect(screen.getByText('Communities: 2')).toBeDefined();
  });
});
