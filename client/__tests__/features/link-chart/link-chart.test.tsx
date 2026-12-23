import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { analyse } from '@/features/link-chart/analysis';
import { LinkChart } from '@/features/link-chart/components/link-chart';
import { ChartToolbar } from '@/features/link-chart/components/chart-toolbar';
import { DEFAULT_STYLE, GROUP_COLOURS, KIND_COLOUR } from '@/features/link-chart/look';
import { EVERYTHING, mostConnected } from '@/features/link-chart/model';
import { LINK_KINDS, lineStyle, type ChartLink, type ChartNode, type LinkKind } from '@/features/link-chart/types';

const GET = vi.hoisted(() => vi.fn());
const layout = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/client', () => ({ apiClient: { GET } }));
interface Canvas { view: { nodes: ChartNode[]; links: ChartLink[] }; positions: Record<string, unknown>; pickedNode: string | null; lit: { nodes: Set<string> } | null }
// The canvas needs a real browser to measure boxes; what it is told to draw is what these tests are about.
vi.mock('next/dynamic', () => ({
  default: () => ({ view, positions, pickedNode, lit }: Canvas) => (
    <div data-testid="canvas" data-picked={pickedNode} data-lit={lit ? [...lit.nodes].join() : ''} data-placed={Object.keys(positions).length} data-lines={view.links.length}>
      {view.nodes.map((node) => <span key={node.id}>{node.label}</span>)}
    </div>
  ),
}));
vi.mock('@/features/link-chart/layout', async (original) => ({ ...(await original<object>()), layout }));
vi.mock('@/features/evidence/components/detail/file-sheet', () => ({ FileSheet: () => null }));

const phone = (i: number): ChartNode => ({ id: `p${i}`, kind: 'phone', label: `+9198${String(i).padStart(8, '0')}`, detail: null, protected: false });
const call = (a: number, b: number): ChartLink => ({
  id: `call:${a}>${b}`, source: `p${a}`, target: `p${b}`, kind: 'call', note: null, confirmed: true, evidenceIds: [], events: [{ at: '2026-10-01T10:00:00Z', evidenceId: null, seconds: 60 }],
});
/** Number 0 and 1 are in touch with many, the rest with one or two. */
const cloud = (boxes: number) => ({
  nodes: Array.from({ length: boxes }, (_, i) => phone(i)),
  links: Array.from({ length: boxes - 1 }, (_, i) => call(i % 2, i + 1)).filter((link) => link.source !== link.target),
});
const ok = (data: unknown) => ({ data: { success: true, data }, response: { status: 200 } });
const noGraph = { error: { message: 'This cannot be worked out just now: the graph database does not answer. Try again later.' }, response: { status: 503 } };

const show = (chart: object, others: Record<string, unknown> = {}) => {
  const replies: Record<string, unknown> = {
    chart: ok({ evidence: [], truncated: false, undrawable: 0, ...chart }), centrality: ok([]), communities: ok([]), 'link-predictions': ok([]), anomalies: ok({ transactionAnomalies: [] }), ...others,
  };
  GET.mockImplementation(async (path: string) => replies[path.split('/').pop()!]);
  return render(<QueryClientProvider client={new QueryClient()}><LinkChart caseId="case-1" /></QueryClientProvider>);
};
const canvas = () => screen.findByTestId('canvas');

beforeEach(() => {
  GET.mockReset();
  layout.mockReset().mockImplementation(async (ids: string[]) => Object.fromEntries(ids.map((id) => [id, { x: 0, y: 0 }])));
});

describe('a link chart with more than 300 boxes', () => {
  it('draws the 300 with the most links, with their names, and says how many there are', async () => {
    show(cloud(812));
    const drawn = await canvas();
    expect(drawn.childElementCount).toBe(300);
    expect(drawn).toHaveTextContent('+919800000000');
    expect(screen.getByText(/300 of 812 boxes are drawn, those with the most links/)).toBeInTheDocument();
    expect(layout.mock.calls[0]![0]).toHaveLength(300);
  });

  it('brings a number onto the chart that Find looks for, and picks it', async () => {
    show(cloud(812));
    expect(await canvas()).not.toHaveTextContent('+919800000811');
    fireEvent.change(screen.getByRole('combobox', { name: 'Find on the chart' }), { target: { value: '00000811' } });
    fireEvent.click(screen.getByRole('button', { name: 'Find' }));
    await waitFor(async () => expect(await canvas()).toHaveTextContent('+919800000811'));
    expect((await canvas()).childElementCount).toBe(300);
    expect(await canvas()).toHaveAttribute('data-picked', 'p811');
  });

  it('draws a small chart whole and says nothing about a limit', async () => {
    show(cloud(40));
    expect((await canvas()).childElementCount).toBe(40);
    expect(screen.queryByText(/boxes are drawn/)).not.toBeInTheDocument();
  });

  it('keeps the picked one even when it has no line', () => {
    const { nodes, links } = cloud(500);
    const alone = phone(9999);
    const kept = mostConnected({ nodes: [...nodes, alone], links }, new Set([alone.id]));
    expect(kept.nodes).toHaveLength(300);
    expect(kept.nodes).toContain(alone);
    expect(kept.links.every((link) => kept.nodes.some((node) => node.id === link.target))).toBe(true);
  });

  it('works out a chart of 3,000 numbers without stopping the page', () => {
    const { nodes, links } = cloud(3000);
    const more = Array.from({ length: 2000 }, (_, i) => call((i * 7) % 3000, (i * 13 + 5) % 3000)).filter((link) => link.source !== link.target);
    const started = performance.now();
    const result = analyse(nodes, [...links, ...more]);
    expect(performance.now() - started).toBeLessThan(3000);
    expect(result.ranked[0]).toMatch(/^p[01]$/);
  });
});

describe('what the chart says when something is missing', () => {
  it('puts the boxes in rows when they cannot be arranged, and says so', async () => {
    layout.mockRejectedValue(new Error('no worker'));
    show(cloud(12));
    expect(await canvas()).toHaveAttribute('data-placed', '12');
    expect(screen.getByText(/could not be arranged and stand in rows/)).toBeInTheDocument();
  });

  it('shows the sentence of the server when the graph database does not answer', async () => {
    show(cloud(4), { centrality: noGraph, communities: noGraph, 'link-predictions': noGraph });
    expect(await screen.findByText(/Possible links are not shown\. This cannot be worked out just now: the graph database does not answer/)).toBeInTheDocument();
    expect(await canvas()).toHaveTextContent('+919800000001');
  });

  it('names the number of records that were read, and does not ask for lines it never uses', async () => {
    show({ ...cloud(4), truncated: true });
    expect(await screen.findByText(/reads 5,000 calls and 5,000 transfers, and this case has more/)).toBeInTheDocument();
    expect(GET.mock.calls.map(([path]) => path)).not.toContain('/api/graph/{caseId}/edges');
  });

  it('counts links and gives nobody a score', async () => {
    show(cloud(8));
    await canvas();
    expect(screen.getByRole('region', { name: 'Most links in these files' })).toHaveTextContent('4 links');
    expect(screen.queryByText(/central|influence|score/i)).not.toBeInTheDocument();
  });
});

describe('lines and colours', () => {
  const recorded = (Object.keys(LINK_KINDS) as LinkKind[]).filter((kind) => kind !== 'predicted');
  /** Hue of a colour in degrees; marigold is near 40. */
  const hue = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255) as [number, number, number];
    const [max, min] = [Math.max(r, g, b), Math.min(r, g, b)];
    if (max === min) return 0;
    const sixth = max === r ? ((g - b) / (max - min)) % 6 : max === g ? (b - r) / (max - min) + 2 : (r - g) / (max - min) + 4;
    return (sixth * 60 + 360) % 360;
  };

  it('draws every recorded line solid and only an unconfirmed one dashed', () => {
    for (const kind of recorded) expect(lineStyle({ kind, confirmed: true }).dash, kind).toBeUndefined();
    expect(lineStyle({ kind: 'owns', confirmed: false }).dash).toBeDefined();
    expect(lineStyle({ kind: 'predicted', confirmed: false }).dash).toBeDefined();
  });

  it('keeps marigold for what a person must look at', () => {
    for (const colour of [...GROUP_COLOURS, ...Object.values(KIND_COLOUR), ...recorded.map((kind) => LINK_KINDS[kind].colour)]) {
      const away = Math.abs(hue(colour) - hue(LINK_KINDS.predicted.colour));
      expect(Math.min(away, 360 - away) > 20 || hue(colour) === 0, colour).toBe(true);
    }
  });

  it('says first what a solid and a dashed line mean', () => {
    render(<ChartToolbar nodes={[]} links={[]} options={EVERYTHING} onChange={vi.fn()} mode="web" onMode={vi.fn()} span={null} style={DEFAULT_STYLE} onStyle={vi.fn()} onFind={vi.fn()} />);
    const [solid, dashed] = screen.getAllByRole('listitem');
    expect(solid).toHaveTextContent('Recorded in a file');
    expect(solid!.querySelector('line')).not.toHaveAttribute('stroke-dasharray');
    expect(dashed).toHaveTextContent('Not confirmed: a person must look');
    expect(dashed!.querySelector('line')).toHaveAttribute('stroke-dasharray');
  });
});
