import React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import CaseLinkChartPage from '@/app/(protected)/cases/[caseId]/graph/page';

const GET = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/client', () => ({ apiClient: { GET } }));
// Both canvases need a real layout engine; their data is what these tests are about.
vi.mock('next/dynamic', () => ({
  default: () => ({ view }: { view: { nodes: unknown[]; links: unknown[] } }) => (
    <div data-testid="canvas">
      {view.nodes.length} boxes, {view.links.length} lines
    </div>
  ),
}));
vi.mock('@/features/link-chart/layout', () => ({ layout: async () => ({}), NODE_WIDTH: 190, NODE_HEIGHT: 56 }));
vi.mock('@/features/evidence/components/detail/file-sheet', () => ({ FileSheet: () => null }));

const ok = (data: unknown, status = 200) => ({ data: { success: true, data }, response: { status } });
const fail = { error: { message: 'Internal server error' }, response: { status: 500 } };
const box = (id: string) => ({ id, kind: 'phone', label: id, detail: null, protected: false });
const chartOf = (overrides: Record<string, unknown> = {}) =>
  ok({ nodes: [], links: [], evidence: [], truncated: false, undrawable: 0, ...overrides });

const answer = (overrides: Record<string, unknown> = {}) => {
  const replies: Record<string, unknown> = {
    chart: chartOf(),
    edges: ok({ edges: [], nextCursor: {} }),
    centrality: ok([]),
    communities: ok([]),
    'link-predictions': ok([]),
    anomalies: ok({ transactionAnomalies: [] }),
    ...overrides,
  };
  GET.mockImplementation(async (path: string) => replies[path.split('/').pop()!]);
};

/** A settled promise, so `use(params)` reads it without suspending. */
const params = Object.assign(Promise.resolve({ caseId: 'case-7' }), {
  status: 'fulfilled',
  value: { caseId: 'case-7' },
});

const show = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <CaseLinkChartPage params={params} />
    </QueryClientProvider>,
  );

const two = chartOf({
  nodes: [box('a'), box('b')],
  links: [{ id: 'l', source: 'a', target: 'b', kind: 'call', note: null, confirmed: true, evidenceIds: [], events: [] }],
});

beforeEach(() => {
  GET.mockReset();
});
afterEach(cleanup);

describe('Link chart page', () => {
  it('asks for the case in the address, never "undefined"', async () => {
    answer();
    show();
    expect(await screen.findByText(/Nothing to draw yet/)).toBeInTheDocument();
    expect(GET).toHaveBeenCalled();
    for (const [, options] of GET.mock.calls) expect(options.params.path).toEqual({ caseId: 'case-7' });
  });

  it('draws what the server sent', async () => {
    answer({ chart: two });
    show();
    expect(await screen.findByTestId('canvas')).toHaveTextContent('2 boxes, 1 lines');
  });

  it('never presents a failed load as a case without links', async () => {
    GET.mockResolvedValue(fail);
    show();
    expect(await screen.findByRole('alert')).toHaveTextContent('Internal server error');
    expect(screen.queryByText(/Nothing to draw/)).not.toBeInTheDocument();
    expect(screen.queryByText(/none found/)).not.toBeInTheDocument();
  });

  it('says when the chart is incomplete', async () => {
    answer({
      chart: chartOf({ nodes: [box('a')], truncated: true, undrawable: 1 }),
    });
    show();
    expect(await screen.findByText(/1 record is not drawn/)).toBeInTheDocument();
    expect(screen.getByText(/Only the newest records are drawn/)).toBeInTheDocument();
  });
});
