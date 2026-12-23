import React from 'react';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CdrWorkspace } from '@/features/cdr/components/cdr-workspace';
import { staysOf } from '@/features/cdr/components/number-answers';
import { callQuery } from '@/features/cdr/lib/choices';
import { piecesOf } from '@/features/cdr/lib/tower-file';
import { goTo } from '../../helpers/address';

const { GET, POST } = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ apiClient: { GET, POST } }));
vi.mock('next/navigation', () => import('../../helpers/address'));

const [A, B, C] = ['+919800000001', '+919800000002', '+919800000003'];
const ok = (data: unknown) => ({ data: { success: true, data }, response: { status: 200 } });
const refused = (message: string) => ({ error: { message }, response: { status: 403 } });
const page = (rows: unknown[], truncated = false) => ok({ rows, truncated });
const at = (row: number) => ({ evidenceId: 'file-1', fileName: 'calls.csv', row });
const contact = { counterparty: B, callCount: 6, smsCount: 1, callsMade: 2, callsReceived: 3, totalDurationS: 4320, nightCallRatio: 0.5, firstCall: '2026-12-01T03:45:00Z', lastCall: '2026-12-01T04:35:00Z' };
const callLine = (i: number) => ({ id: `c${i}`, at: '2026-12-01T03:45:00.000Z', kind: 'call', caller: A, callee: B, seconds: 65, cellId: null, lac: null, imei: null, circle: null, source: at(i) });

/** What the server answers, by the last part of the path. */
let replies: Record<string, unknown>;
const asked = (name: string) => [...GET.mock.calls, ...POST.mock.calls].filter(([path]) => String(path).endsWith(`/${name}`)).map(([, init]) => init);

beforeEach(() => {
  replies = {
    cases: ok({ total: 1, data: [{ id: 'c1', firNumber: '12', firYear: 2026 }] }),
    permissions: ok([{ resource: 'cdr', action: 'read' }, { resource: 'cdr', action: 'write' }]),
    numbers: page([{ number: B, callCount: 4, smsCount: 0 }, { number: A, callCount: 9, smsCount: 7 }]),
    'top-contacts': page([contact]),
    calls: ok({ rows: Array.from({ length: 50 }, (_, i) => callLine(i + 2)), total: 5000, page: 1, pageSize: 50 }),
  };
  const answer = async (path: string) => replies[path.split('/').pop()!] ?? page([]);
  GET.mockReset().mockImplementation(answer);
  POST.mockReset().mockImplementation(answer);
  goTo('/cdr');
});

const show = (address = '/cdr?caseId=c1') => {
  goTo(address);
  return render(<QueryClientProvider client={new QueryClient()}><CdrWorkspace /></QueryClientProvider>);
};
const cellsOf = (row: HTMLElement) => within(row).getAllByRole('cell').map((cell) => cell.textContent);
const tab = async (name: string) => fireEvent.click(await screen.findByRole('tab', { name }));

describe('phone records of a case', () => {
  it('shows nothing about calls until a case is chosen, and keeps the choice in the address', async () => {
    show('/cdr');
    await screen.findByRole('option', { name: /12/ });
    expect(document.body).not.toHaveTextContent(/\+91/);
    expect(POST).not.toHaveBeenCalled();
    fireEvent.change(screen.getByRole('combobox', { name: 'Case' }), { target: { value: 'c1' } });
    expect(await screen.findByRole('region', { name: `Number ${A}` })).toBeInTheDocument();
    expect(window.location.search).toBe('?caseId=c1');
  });

  it('says so when the case has no call records, and shows a refusal as a refusal', async () => {
    replies.numbers = page([]);
    const { unmount } = show();
    expect(await screen.findByText('This case has no call records yet')).toBeInTheDocument();
    unmount();
    replies.numbers = refused('You are not assigned to this case.');
    show();
    expect(await screen.findByRole('alert')).toHaveTextContent('You are not assigned to this case.');
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });

  it('says how many numbers of protected people are left out, also when none remains', async () => {
    replies.numbers = ok({ rows: [{ number: A, callCount: 3 }], truncated: false, hidden: 2 });
    const { unmount } = show();
    expect(await screen.findByText('2 numbers belong to protected people and are not listed.')).toBeInTheDocument();
    unmount();
    replies.numbers = ok({ rows: [], truncated: false, hidden: 1 });
    show();
    expect(await screen.findByText('1 number belongs to a protected person and is not listed.')).toBeInTheDocument();
    expect(screen.queryByText(/no call records yet/)).toBeNull();
    // The calls themselves can still be read, without the number.
    await tab('All calls and messages');
    expect(await screen.findByRole('table', { name: 'Calls and messages' })).toBeInTheDocument();
  });

  it('opens the most active number, and counts messages apart from calls', async () => {
    show();
    const numbers = await screen.findByRole('table', { name: 'Numbers' });
    expect(within(numbers).getAllByRole('row').slice(1).map(cellsOf)).toEqual([[A, '2', '7'], [B, '4', '0']]);
    expect(await screen.findByRole('region', { name: `Number ${A}` })).toBeInTheDocument();
    expect(asked('top-contacts')[0]).toMatchObject({ params: { path: { caseId: 'c1' } }, body: { target: A } });
  });

  it('keeps who called apart from who was called, and says what night means', async () => {
    show();
    const table = await screen.findByRole('table', { name: 'Who it was in touch with' });
    expect(within(table).getAllByRole('columnheader').slice(0, 6).map((head) => head.textContent)).toEqual(['Number', 'Called', 'Was called by', 'Messages', 'Talk time', 'At night']);
    expect(cellsOf(within(table).getAllByRole('row')[1]!).slice(0, 7)).toEqual([B, '2', '3', '1', '1 h 12 min', '3 of 6', '1 Dec 2026, 09:15']);
    expect(screen.getByText(/22:00 to 06:00 Indian time/)).toBeInTheDocument();
    expect(screen.queryByText('Who it calls')).not.toBeInTheDocument();
  });

  it('finds one of 5,000 numbers by its digits and does not draw them all', async () => {
    replies.numbers = page(Array.from({ length: 5000 }, (_, i) => ({ number: `+9198${String(i).padStart(8, '0')}`, callCount: 5000 - i, smsCount: 0 })), true);
    show();
    const numbers = await screen.findByRole('table', { name: 'Numbers' });
    expect(within(numbers).getAllByRole('row')).toHaveLength(51);
    expect(screen.getByText(/Only the 5,000 most active numbers are here/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Find a number'), { target: { value: '98 0000 4321' } });
    expect(within(screen.getByRole('table', { name: 'Numbers' })).getAllByRole('row').slice(1)).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: '+919800004321' }));
    expect(window.location.search).toContain('number=%2B919800004321');
  });

  it('gives the first and last call of each day with the file and row', async () => {
    replies['daily-calls'] = page([{ day: '2012-07-10', calls: 5, first: { at: '2012-07-09T18:45:00Z', other: B, made: true, seconds: 20, source: at(2) }, last: { at: '2012-07-10T07:00:00Z', other: null, made: false, seconds: null, source: at(6) } }]);
    show();
    await tab('First and last call');
    const row = (await within(await screen.findByRole('table', { name: 'First and last call of each day' })).findAllByRole('row'))[1]!;
    expect(row).toHaveTextContent('10 Jul 2012');
    expect(row).toHaveTextContent(`00:15 to ${B}`);
    expect(row).toHaveTextContent('12:30 from a protected number');
    expect(within(row).getByRole('button', { name: 'calls.csv, row 2' })).toBeInTheDocument();
    // The day opens as the records behind it, by Indian days.
    fireEvent.click(within(row).getByRole('button', { name: 'Show the day' }));
    await waitFor(() => expect(asked('calls')).toHaveLength(1));
    expect(asked('calls')[0].params.query).toMatchObject({ number: A, from: '2012-07-09T18:30:00.000Z', to: '2012-07-10T18:30:00.000Z', sort: 'time', order: 'asc' });
  });

  it('shows the way of a phone as stays at towers, and what a tower cannot tell', async () => {
    const step = (cellId: string, startTime: string, address: string | null) => ({ cellId, lac: '7', lat: null, lng: null, address, startTime, source: at(2) });
    replies['location-trail'] = page([step('T1', '2012-07-10T03:00:00Z', 'Fictional Chowk'), step('T1', '2012-07-10T04:00:00Z', 'Fictional Chowk'), step('T2', '2012-07-10T06:00:00Z', null)]);
    show();
    await tab('Where it was');
    const table = await screen.findByRole('table', { name: 'Way of the phone' });
    expect(within(table).getAllByRole('row')).toHaveLength(3);
    expect(within(table).getAllByRole('row')[1]).toHaveTextContent('10 Jul 2012, 09:30');
    expect(screen.getByText(/does not show the spot, nor that the phone stayed there/)).toBeInTheDocument();
    expect(screen.getByText(/1 tower on this way has no address yet/)).toBeInTheDocument();
  });

  it('puts 5,000 steps between two towers together', () => {
    const steps = Array.from({ length: 5000 }, (_, i) => ({ cellId: `T${Math.floor(i / 100) % 2}`, lac: '7', lat: null, lng: null, address: null, startTime: new Date(i * 60_000).toISOString(), source: at(i) }));
    const stays = staysOf(steps);
    expect(stays).toHaveLength(50);
    expect(stays.every((stay) => stay.records === 100)).toBe(true);
  });

  it.each([
    ['Bursts', 'burst-detection', { threshold: 10, windowMinutes: 60 }, [{ windowStart: '2012-07-10T03:00:00Z', windowEnd: '2012-07-10T03:30:00Z', callCount: 14 }], '14'],
    ['Conference calls', 'conference-calls', { overlapSeconds: 60 }, [{ actor: A, anchorTime: '2012-07-10T05:00:00Z', overlaps: true, calls: [{ number: B, at: '2012-07-10T05:00:00Z', seconds: 300, source: at(3) }, { number: C, at: '2012-07-10T05:00:40Z', seconds: 60, source: at(4) }] }], '10:30:40'],
    ['Handset and SIM', 'imei-imsi', {}, [{ swapType: 'HANDSET_SWAP', imei: '356938035643809', imsi: null, number: A, firstSeen: '2012-07-10T03:00:00Z', lastSeen: '2012-07-10T03:00:00Z' }], 'Handset changed'],
  ])('answers under %s', async (name, path, body, rows, text) => {
    replies[path] = page(rows);
    show();
    await tab(name);
    expect(await screen.findByRole('table', { name: { Bursts: 'Many calls in a short time' }[name] ?? name })).toHaveTextContent(text);
    expect(asked(path)[0].body).toEqual({ target: A, ...body });
  });

  it('reads roaming from its own part of the answer', async () => {
    replies['roaming-periods'] = ok({ roaming: { rows: [{ circle: 'Mumbai', startTime: '2012-07-10T03:00:00Z', endTime: '2012-07-11T03:00:00Z', callCount: 3, smsCount: 1 }], truncated: false }, sms: { rows: [], truncated: false } });
    show();
    await tab('Roaming');
    expect(await screen.findByRole('table', { name: 'Roaming' })).toHaveTextContent('Mumbai');
  });

  it('compares two numbers: their contact, who both know and what followed', async () => {
    replies['first-last'] = page([{ firstCall: '2012-07-09T18:45:00Z', lastCall: '2012-07-12T08:00:00Z', callCount: 6, firstSource: at(2), lastSource: at(7) }]);
    replies['common-numbers'] = page([{ number: C, targetCount: 2, totalCalls: 5, smsCount: 1, firstContact: '2012-07-09T18:45:00Z', lastContact: '2012-07-12T08:00:00Z' }]);
    show(`/cdr?caseId=c1&ask=two&with=${encodeURIComponent(B)}`);
    expect(await screen.findByText(/6 calls and messages between them/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'calls.csv, row 7' })).toBeInTheDocument();
    expect(within(await screen.findByRole('table', { name: 'Contacts of both' })).getAllByRole('row')[1]).toHaveTextContent(C);
    expect(asked('follow-up-calls').map((init) => [init.body.a, init.body.b])).toEqual([[A, B], [B, A]]);
  });

  it('limits an analysis to the days in the address, both included', async () => {
    show('/cdr?caseId=c1&since=2012-07-10&until=2012-07-11');
    await screen.findByRole('table', { name: 'Who it was in touch with' });
    expect(asked('top-contacts')[0].body.range).toEqual({ start: '2012-07-09T18:30:00.000Z', end: '2012-07-11T18:29:59.999Z' });
  });
});

describe('one place and one time', () => {
  const cell = { cellId: 'T1', lac: '7', records: 12, address: 'Fictional Chowk', firstSeen: '2012-07-10T03:00:00Z', lastSeen: '2012-07-10T05:00:00Z' };
  const ask = async () => {
    show('/cdr?caseId=c1&tab=place');
    fireEvent.click(await screen.findByRole('checkbox', { name: 'T1, LAC 7' }));
    fireEvent.click(screen.getByRole('button', { name: 'Who was there?' }));
  };

  it('asks with the towers and the time, and says that being there means little', async () => {
    replies.cells = page([cell]);
    replies['tower-dump'] = page([{ number: B, presenceCount: 3, towerIds: ['T1'], firstSeen: '2012-07-10T03:10:00Z', lastSeen: '2012-07-10T04:00:00Z' }]);
    await ask();
    expect(await screen.findByRole('table', { name: 'Phones at these towers' })).toHaveTextContent(B);
    expect(asked('tower-dump')[0].body).toEqual({ towers: ['T1:7'], window: { start: '2012-07-10T03:00:00.000Z', end: '2012-07-10T05:01:00.000Z' } });
    expect(screen.getByText(/most people there have nothing to do with the case/)).toBeInTheDocument();
  });

  it('says that a warrant is missing, and does not look like an empty answer', async () => {
    replies.cells = page([cell]);
    replies['tower-dump'] = refused('No active warrant for TOWER_DUMP on case c1');
    await ask();
    expect(await screen.findByRole('alert')).toHaveTextContent('No active warrant for a tower dump is recorded in your name on this case.');
    expect(screen.queryByText(/No phone has a record/)).not.toBeInTheDocument();
  });
});

describe('all calls and messages', () => {
  it('shows a page of 5,000 with the number of all, and goes on', async () => {
    show('/cdr?caseId=c1&tab=calls');
    expect(await screen.findByText('1 to 50 of 5,000 records')).toBeInTheDocument();
    expect(within(screen.getByRole('table', { name: 'Calls and messages' })).getAllByRole('row')).toHaveLength(51);
    expect(screen.queryByRole('columnheader', { name: 'Tower' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    await waitFor(() => expect(asked('calls').at(-1).params.query).toMatchObject({ page: '2', pageSize: '50' }));
  });

  it('filters by what is typed, in Indian time, and downloads the same choice', async () => {
    show('/cdr?caseId=c1&tab=calls');
    await screen.findByText('1 to 50 of 5,000 records');
    fireEvent.change(screen.getByLabelText('Number'), { target: { value: '9800000001' } });
    fireEvent.change(screen.getByLabelText('From (Indian time)'), { target: { value: '2012-07-10T00:00' } });
    fireEvent.change(screen.getByLabelText('Time of day'), { target: { value: 'true' } });
    fireEvent.change(screen.getByLabelText('Order'), { target: { value: 'longest' } });
    fireEvent.click(screen.getByRole('button', { name: 'Show' }));
    const wanted = { number: '9800000001', from: '2012-07-09T18:30:00.000Z', night: 'true', sort: 'duration', order: 'desc' };
    await waitFor(() => expect(asked('calls').at(-1).params.query).toMatchObject(wanted));
    expect(await screen.findByRole('columnheader', { name: 'Tower' })).toBeInTheDocument();

    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:x'), revokeObjectURL: vi.fn() }));
    replies.download = { data: new Blob(['x']), response: { status: 200 } };
    fireEvent.click(await screen.findByRole('button', { name: 'Download as CSV' }));
    await waitFor(() => expect(asked('download')).toHaveLength(1));
    expect(asked('download')[0].params.query).toEqual(wanted);
  });

  it('does not ask for the calls between two numbers when only the second is given', () => {
    expect(callQuery((key) => ({ other: B, way: 'made', cell: 'T1' })[key] ?? '')).toEqual({});
  });
});

describe('the tower list', () => {
  it('sends a large list in pieces, each with the headings and none cut inside an address', () => {
    const lines = Array.from({ length: 4000 }, (_, i) => `C${i},7,28.6,77.2,"Fictional\nRoad ${i}"`);
    const pieces = piecesOf(['\uFEFFcellId,lac,lat,lng,address', ...lines].join('\n'), 20_000);
    expect(pieces.length).toBeGreaterThan(5);
    for (const piece of pieces) {
      expect(piece.startsWith('cellId,lac')).toBe(true);
      expect(piece.split('"').length % 2).toBe(1);
    }
    expect(pieces.flatMap((piece) => piece.match(/^C\d+,/gm) ?? [])).toHaveLength(4000);
  });

  it('says how many towers were taken, kept and left out', async () => {
    replies.import = ok({ upserted: 3, invalid: 1, kept: 2 });
    show('/cdr?caseId=c1&tab=towers');
    fireEvent.change(await screen.findByLabelText('Tower list as CSV'), { target: { files: [new File(['cellId,lac\nC1,7'], 'towers.csv')] } });
    fireEvent.click(screen.getByRole('button', { name: 'Add the towers' }));
    const said = await screen.findByText(/3 towers added or brought up to date/);
    expect(said.parentElement).toHaveTextContent('2 towers were on the list already and stayed as they were');
    expect(said.parentElement).toHaveTextContent('1 row was left out');
  });

  it('is not offered to somebody who may only read', async () => {
    replies.permissions = ok([{ resource: 'cdr', action: 'read' }]);
    show('/cdr?caseId=c1&tab=towers');
    expect(await screen.findByText(/may add a tower list/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Tower list as CSV')).not.toBeInTheDocument();
  });
});
