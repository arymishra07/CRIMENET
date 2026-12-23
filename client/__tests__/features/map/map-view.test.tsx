import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { latLngToCell } from 'h3-js';
import { MapView } from '@/features/map/components/map-view';
import { panelCases, placeOf } from '@/features/map/lib/panel-cases';
import { askedPeriod, shownPeriod } from '@/features/map/lib/period';
import { goTo } from '../../helpers/address';
// The map is loaded on demand. Loaded here, compiling it does not use up the test's own waiting time.
import '@/features/map/components/map-canvas';

const { GET, map, drawn } = vi.hoisted(() => ({
  GET: vi.fn(),
  map: { fitBounds: vi.fn(), points: [] as number[][] },
  drawn: { last: null as null | { incidents: { id: string }[]; onPick: (selection: unknown) => void } },
}));
vi.mock('@/lib/api/client', () => ({ apiClient: { GET } }));
vi.mock('next/navigation', () => import('../../helpers/address'));
vi.mock('maplibre-gl', () => {
  class Map {
    on(event: string, then: () => void) { if (event === 'load') setTimeout(then); }
    addControl() {}
    remove() {}
    setStyle() {}
    easeTo() {}
    fitBounds(...args: unknown[]) { map.fitBounds(...args); }
  }
  class Bounds { extend(point: number[]) { map.points.push(point); } }
  class Control {}
  return { setWorkerUrl: vi.fn(), Map, AttributionControl: Control, NavigationControl: Control, ScaleControl: Control, LngLatBounds: Bounds };
});
vi.mock('maplibre-gl/dist/maplibre-gl.css', () => ({}));
vi.mock('@deck.gl/mapbox', () => ({ MapboxOverlay: class { setProps() {} } }));
vi.mock('@/features/map/lib/pmtiles-protocol', () => ({ registerPMTilesProtocol: vi.fn() }));
vi.mock('@/features/map/lib/map-style', () => ({ getMapStyle: vi.fn(), getPlainStyle: vi.fn(), hasBasemap: async () => true }));
vi.mock('@/features/map/hooks/use-map-layers', () => ({ useMapLayers: (params: typeof drawn.last) => { drawn.last = params; return []; } }));

const incident = (id: string, more: object = {}) => ({
  id, caseId: id, caseNumber: `${id.slice(1)}/2024`, offenseType: 'VEHICLE_THEFT', status: 'OPEN', lat: 28.7, lng: 77.1, occurredAt: '2024-03-04T18:30:00Z', ...more,
});
const answer = (incidents: ReturnType<typeof incident>[], more: object = {}) => ({
  incidents, total: incidents.length, withoutPlace: 0,
  span: incidents.length ? { first: incidents.at(-1)!.occurredAt, last: incidents[0]!.occurredAt } : null, ...more,
});
const ok = (data: unknown) => ({ data: { success: true, data }, response: { status: 200 } });
const failed = (message: string, status = 500) => ({ error: { message }, response: { status } });

let replies: { incidents: unknown; zones: unknown };
const asked = (name: string) => GET.mock.calls.filter(([path]) => String(path).endsWith(name)).map(([, init]) => init);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-23T01:00:00Z') });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({} as never);
  replies = { incidents: ok(answer([incident('c2', { occurredAt: '2024-05-01T10:00:00Z', lat: 19.07, lng: 72.87, offenseType: 'ROBBERY' }), incident('c1')])), zones: ok([]) };
  GET.mockReset().mockImplementation(async (path: string) => (path.endsWith('incidents') ? replies.incidents : replies.zones));
  map.fitBounds.mockClear();
  map.points = [];
  drawn.last = null;
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const show = (address = '/map') => {
  goTo(address);
  return render(<QueryClientProvider client={new QueryClient()}><MapView /></QueryClientProvider>);
};

describe('what the map shows when it opens', () => {
  it('shows incidents of years ago, and says which days it shows', async () => {
    show();
    expect(await screen.findByText('2 incidents, 4 Mar 2024 to 23 Dec 2026.')).toBeInTheDocument();
    expect(asked('incidents')[0].params.query).toEqual({});
    await waitFor(() => expect(drawn.last!.incidents.map((i) => i.id)).toEqual(['c2', 'c1']));
    await waitFor(() => expect(map.fitBounds).toHaveBeenCalledTimes(1));
    expect(map.points).toEqual([[72.87, 19.07], [77.1, 28.7]]);
  });

  it('says how many cases have no place and how many were left out', async () => {
    replies.incidents = ok(answer([incident('c1')], { total: 5120, withoutPlace: 3 }));
    show();
    const note = await screen.findByText(/Only the newest 1 of 5,120 are here/);
    expect(note).toHaveTextContent('Choose fewer days to see the others. 3 cases have no place and are not shown.');
  });

  it('says so when no case has a place, instead of showing an empty map', async () => {
    replies.incidents = ok(answer([], { withoutPlace: 1 }));
    show();
    expect(await screen.findByText('None of your cases has a place yet, so there is nothing to draw. 1 case has no place and is not shown.')).toBeInTheDocument();
  });

  it('asks the server for the days that are chosen, keeps them in the address and names them when there is nothing', async () => {
    show();
    await screen.findByText(/^2 incidents/);
    replies.incidents = ok(answer([], { span: { first: '2024-03-04T18:30:00Z', last: '2024-05-01T10:00:00Z' } }));
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '0020-01-01' } });
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2025-01-01' } });
    expect(await screen.findByText('No incident between 1 Jan 2025 and 23 Dec 2026.')).toBeInTheDocument();
    expect(asked('incidents')).toHaveLength(2);
    expect(asked('incidents')[1].params.query).toEqual({ from: '2024-12-31T18:30:00.000Z', to: '2026-12-23T18:29:59.999Z' });
    expect(window.location.search).toBe('?from=2025-01-01&to=2026-12-23');
    fireEvent.click(screen.getByRole('button', { name: 'Show all days' }));
    await waitFor(() => expect(window.location.search).toBe(''));
  });

  it('draws one offence only and says how many of how many', async () => {
    show('/map?offence=ROBBERY');
    expect(await screen.findByText('1 of 2 incidents drawn, by the offence and the time chosen below.')).toBeInTheDocument();
    expect(asked('zones')[0].params.query).toEqual({ offenseType: 'ROBBERY' });
  });
});

describe('the map opened from a case', () => {
  it('goes to the place of the case, picks it and leads back or to all cases', async () => {
    replies.incidents = ok(answer([incident('c1')]));
    show('/map?caseId=c1');
    expect(await screen.findByText('Only case 1/2024 is shown.')).toBeInTheDocument();
    expect(asked('incidents')[0].params.query).toEqual({ caseId: 'c1' });
    expect(screen.getByRole('link', { name: 'Back to the case' })).toHaveAttribute('href', '/cases/c1');
    const panel = screen.getByRole('complementary', { name: 'Location details' });
    expect(within(panel).getByRole('link', { name: /Case 1\/2024/ })).toHaveTextContent('Vehicle theft · 5 Mar 2024 · Open');
    await waitFor(() => expect(map.fitBounds).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ maxZoom: 14 })));
    fireEvent.click(screen.getByRole('button', { name: 'Show all cases' }));
    await waitFor(() => expect(asked('incidents')[1].params.query).toEqual({}));
    expect(window.location.search).toBe('');
  });

  it('says so when the case has no place', async () => {
    replies.incidents = ok(answer([], { withoutPlace: 1 }));
    show('/map?caseId=c1');
    expect(await screen.findByText('No place is recorded for this case, so it cannot be shown on the map.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Show all cases' })).toBeInTheDocument();
  });
});

describe('a map that cannot be loaded', () => {
  it('looks like a failure and can be tried again', async () => {
    replies.incidents = failed('The database is slow. Try again.');
    show();
    expect(await screen.findByRole('alert')).toHaveTextContent('The incidents could not be loaded.The database is slow. Try again.');
    expect(screen.queryByTestId('command-map')).not.toBeInTheDocument();
    replies.incidents = ok(answer([incident('c1')]));
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText(/^1 incident,/)).toBeInTheDocument();
  });

  it('shows a refusal here and does not send the officer to another page', async () => {
    replies.incidents = failed('Role "FORENSIC_EXPERT" does not have "read" access to "map".', 403);
    show();
    await screen.findByRole('alert');
    for (const init of [...asked('incidents'), ...asked('zones')]) expect(init.headers).toEqual({ 'x-inline-errors': '1' });
  });

  it('still shows the incidents when only the cells are missing, and says so', async () => {
    replies.zones = failed('The cells are being worked out.');
    show();
    expect(await screen.findByRole('alert')).toHaveTextContent('The cells could not be loaded: The cells are being worked out.');
    expect(await screen.findByText(/^2 incidents/)).toBeInTheDocument();
  });
});

describe('picking on the map', () => {
  it('lists every case at a spot, and closes', async () => {
    replies.incidents = ok(answer([incident('c3'), incident('c1')]));
    show();
    await waitFor(() => expect(drawn.last?.incidents).toHaveLength(2));
    act(() => drawn.last!.onPick({ kind: 'point', lat: 28.7, lng: 77.1 }));
    const panel = screen.getByRole('complementary', { name: 'Location details' });
    expect(panel).toHaveTextContent('Incidents at this spot28.70000° N, 77.10000° E');
    expect(within(panel).getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual(['/cases/c3', '/cases/c1']);
    fireEvent.click(within(panel).getByRole('button', { name: 'Close panel' }));
    expect(screen.queryByRole('complementary', { name: 'Location details' })).not.toBeInTheDocument();
  });

  it('names a cell by its place, counts what is recorded and gives no score', async () => {
    const h3Index = latLngToCell(28.7, 77.1, 8);
    replies.zones = ok([{ h3Index, offenseType: null, riskScore: 0.82, band: 'RED', computedAt: '2026-12-23T00:00:00Z' }]);
    show();
    await waitFor(() => expect(drawn.last?.incidents).toHaveLength(2));
    act(() => drawn.last!.onPick({ kind: 'cell', h3Index }));
    const panel = screen.getByRole('complementary', { name: 'Location details' });
    expect(panel).toHaveTextContent('1 incident is recorded in this cell, 4 Mar 2024 to 23 Dec 2026.');
    expect(document.body).not.toHaveTextContent(new RegExp(`${h3Index}|82|risk|score`, 'i'));
  });

  it('puts the panel below on a phone and leaves the tools inside the window', async () => {
    show('/map?caseId=c1');
    const panel = await screen.findByRole('complementary', { name: 'Location details' });
    expect(panel.className.split(' ')).toEqual(expect.arrayContaining(['bottom-0', 'h-1/2', 'sm:h-full', 'sm:w-[360px]']));
    const tools = await screen.findByTestId('map-tools');
    expect(tools.className.split(' ')).toEqual(expect.arrayContaining(['right-0', 'sm:right-[360px]']));
    expect(tools.className.split(' ')).not.toContain('right-[360px]');
  });

  it('lists the incidents drawn inside a cell and no others', () => {
    const h3Index = latLngToCell(28.7, 77.1, 8);
    const elsewhere = incident('c2', { lat: 19.07, lng: 72.87 });
    expect(panelCases({ kind: 'cell', h3Index }, [incident('c1'), elsewhere]).map((c) => c.id)).toEqual(['c1']);
    expect(panelCases(null, [incident('c1')])).toEqual([]);
    expect(placeOf({ kind: 'cell', h3Index })).toMatch(/^Around 28\.\d{5}° N, 77\.\d{5}° E$/);
  });
});

describe('the same incidents as a list', () => {
  it('is one press away', async () => {
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Show as a list' }));
    const table = await screen.findByRole('table', { name: 'Incidents on the map' });
    expect(within(table).getAllByRole('row').slice(1).map((row) => within(row).getAllByRole('cell').map((cell) => cell.textContent))).toEqual([
      ['1 May 2024, 15:30', 'Case 2/2024', 'Robbery', 'Open', '19.07000° N, 72.87000° E'],
      ['5 Mar 2024', 'Case 1/2024', 'Vehicle theft', 'Open', '28.70000° N, 77.10000° E'],
    ]);
    expect(window.location.search).toBe('?view=list');
  });

  it('is what a browser that cannot draw the map gets, with the reason', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    show();
    expect(await screen.findByRole('table', { name: 'Incidents on the map' })).toBeInTheDocument();
    expect(screen.getByRole('note')).toHaveTextContent('This browser cannot draw the map');
    expect(screen.queryByTestId('command-map')).not.toBeInTheDocument();
  });
});

describe('the period of the map', () => {
  const span = { first: '2024-03-04T18:30:00Z', last: '2024-05-01T10:00:00Z' };
  const now = Date.parse('2026-12-23T01:00:00Z');
  const iso = ({ from, to }: { from: number; to: number }) => [new Date(from).toISOString(), new Date(to).toISOString()];

  it('begins the day before the first case and ends now, also when the last case lies ahead', () => {
    expect(iso(shownPeriod({}, span, now))).toEqual(['2024-03-03T18:30:00.000Z', '2026-12-23T01:00:00.000Z']);
    expect(iso(shownPeriod({}, { ...span, last: '2027-01-01T00:00:00Z' }, now))[1]).toBe('2027-01-01T00:00:00.000Z');
  });

  it('is never turned round, whatever days are chosen', () => {
    for (const [from, to] of [['', '2020-01-01'], ['2030-01-01', ''], ['2024-04-01', '2024-04-01'], ['', '']] as const) {
      const period = shownPeriod(askedPeriod(from, to), span, now);
      expect(period.from).toBeLessThan(period.to);
    }
  });
});
