import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ErasurePage from '@/app/(protected)/admin/erasure/page';

const { GET, POST } = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ apiClient: { GET, POST } }));

const ok = (data: unknown) => ({ data: { success: true, data }, response: { status: 200 } });
const refused = (message: string) => ({ error: { message }, response: { status: 409 } });
const at = '2026-06-01T04:00:00Z';
const place = (id: string, extra: object = {}) => ({
  place: id, store: 'DATABASE', plan: 'REMOVE', what: `What of ${id}`, note: null, blockedBy: [], goes: 2, shared: 0, stays: 0, progress: null, ...extra,
});
const progress = (state: string, extra: object = {}) => ({ state, reported: null, found: null, attempts: 0, problem: null, ...extra });
const summary = { id: 'er-1', caseId: 'case-1', state: 'PENDING', legalHold: false, requestedAt: at };
const pending = {
  ...summary, execution: 'SUSPENDED', reason: 'Order 12/2026', fence: 0, requestedBy: { id: 'adm-1', name: 'Officer One' },
  approvals: { supervisor: { by: { id: 'sup-1', name: 'Officer Two' }, at }, administrator: null }, closed: null, may: ['APPROVE', 'REFUSE'], inventory: null, run: 0, places: [],
};
const counted = {
  ...pending, state: 'INVENTORIED', fence: 3, may: ['REFUSE', 'INVENTORY', 'REHEARSE'], inventory: { at, hash: 'abc123', backupsUntil: null },
  places: [
    place('Finding', { blockedBy: ['Finding', 'ReviewEvent'] }), place('Person', { goes: 4, shared: 3 }), place('Case', { plan: 'CLEAR', goes: 1 }),
    place('CallRecord', { goes: 0 }), place('ledger', { plan: 'STAYS', goes: 0, stays: null, note: 'The chain breaks' }), place('logs', { plan: 'BY_HAND', goes: 0, stays: null }),
  ],
};
let request: Record<string, unknown>;
let permissions: object[];

beforeEach(() => {
  request = pending;
  permissions = [{ resource: 'erasure', action: 'approve' }, { resource: 'system', action: 'config' }];
  POST.mockReset().mockResolvedValue(ok({ id: 'er-1' }));
  GET.mockReset().mockImplementation(async (path: string) => {
    if (path === '/api/me/permissions') return ok(permissions);
    if (path === '/api/erasure') return ok([{ ...summary, state: request.state, legalHold: request.legalHold }]);
    if (path === '/api/erasure/{id}') return ok(request);
    throw new Error(path);
  });
});
afterEach(cleanup);

async function open() {
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ErasurePage /></QueryClientProvider>);
  fireEvent.click(await screen.findByRole('button', { name: 'Open the request for case case-1' }));
  return within(await screen.findByRole('region', { name: 'Erasure request' }));
}
const sent = (step: string) => POST.mock.calls.filter(([path]) => path === `/api/erasure/{id}/${step}`).map(([, options]) => options.body);

describe('the page for erasure requests', () => {
  it('says that this is a rehearsal, and never that something was deleted', async () => {
    request = counted;
    await open();
    expect(screen.getByText('This is a rehearsal. Nothing is deleted here, and no setting turns deletion on.')).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/(was|were|has been|have been|is now) (deleted|erased|removed)/i);
  });

  it('shows who approved and offers only what the server allows', async () => {
    const panel = await open();
    expect(panel.getByText(/Officer Two/)).toBeInTheDocument();
    expect(panel.getByText('Not given')).toBeInTheDocument();
    expect(panel.queryByRole('button', { name: /rehearsal|count/i })).not.toBeInTheDocument();
    fireEvent.click(panel.getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(sent('approve')).toHaveLength(1));
    expect(panel.getByRole('button', { name: 'Refuse the request' })).toBeDisabled();
    fireEvent.change(panel.getByLabelText('Why the request ends'), { target: { value: ' Appeal is open ' } });
    fireEvent.click(panel.getByRole('button', { name: 'Refuse the request' }));
    await waitFor(() => expect(sent('refuse')).toEqual([{ reason: 'Appeal is open' }]));
  });

  it('lists what would go, what is shared, what blocks it, and hides empty places until asked', async () => {
    request = counted;
    const panel = await open();
    const cells = (name: RegExp) => within(panel.getByRole('row', { name })).getAllByRole('cell').map((cell) => cell.textContent);
    expect(cells(/What of Person/)).toEqual(['What of Person', '4', '3', '0', 'Not rehearsed']);
    expect(cells(/What of Finding/)[0]).toContain('Blocked today: the database refuses to delete from Finding, ReviewEvent.');
    expect(cells(/What of Case/)[1]).toBe('1emptied, row stays');
    expect(cells(/What of ledger/)[3]).toBe('Not known');
    expect(panel.getByText('Hold the data. Nobody has set for how long.')).toBeInTheDocument();
    expect(panel.queryByText('What of CallRecord')).not.toBeInTheDocument();
    fireEvent.click(panel.getByLabelText('Show the 1 places where nothing was found'));
    expect(panel.getByText('What of CallRecord')).toBeInTheDocument();
  });

  it('sends the number of the request it shows, and the stores that are to fail', async () => {
    request = counted;
    const panel = await open();
    fireEvent.click(panel.getByLabelText('Graph'));
    fireEvent.click(panel.getByRole('button', { name: 'Start the rehearsal' }));
    await waitFor(() => expect(sent('rehearse')).toEqual([{ expectedFence: 3, outage: ['GRAPH'] }]));
  });

  it('keeps the reason of a refusal on the screen when the request has changed under it', async () => {
    request = counted;
    const panel = await open();
    POST.mockImplementation(async () => {
      request = { ...counted, state: 'ON_HOLD', legalHold: true, fence: 4, may: ['REFUSE'] };
      return refused('This case is under legal hold.');
    });
    fireEvent.click(panel.getByRole('button', { name: 'Start the rehearsal' }));
    expect(await panel.findByText('Yes. Nothing goes on until it is lifted.')).toBeInTheDocument();
    expect(panel.getByRole('alert')).toHaveTextContent('This case is under legal hold.');
    expect(panel.queryByRole('button', { name: /rehearsal/ })).not.toBeInTheDocument();
  });

  it('says how far a rehearsal got and why it stopped', async () => {
    request = { ...counted, state: 'WAITING', may: ['REFUSE', 'INVENTORY', 'REHEARSE'], run: 1, places: [
      place('Finding', { progress: progress('VERIFIED', { attempts: 1 }) }), place('Person', { progress: progress('NOT_VERIFIED', { attempts: 2, problem: 'NO_SECOND_READING' }) }),
      place('ledger', { plan: 'STAYS', progress: progress('STAYS') }),
    ] };
    const panel = await open();
    expect(panel.getByText('1 of 2 places simulated and read a second time.')).toBeInTheDocument();
    expect(panel.getByText('Not verified: a second reading was not possible (attempt 2)')).toBeInTheDocument();
    expect(panel.getByRole('button', { name: 'Go on with the rehearsal' })).toBeEnabled();
  });

  it('finishes only when every place out of reach is ticked', async () => {
    request = { ...counted, state: 'RECONCILED', fence: 7, may: ['REFUSE', 'FINISH'] };
    const panel = await open();
    expect(panel.getByRole('button', { name: 'Finish the rehearsal' })).toBeDisabled();
    fireEvent.click(panel.getByLabelText('What of logs'));
    fireEvent.click(panel.getByRole('button', { name: 'Finish the rehearsal' }));
    await waitFor(() => expect(sent('finish')).toEqual([{ expectedFence: 7, checkedByHand: ['logs'] }]));
  });

  it('lets an administrator ask, and a supervisor not', async () => {
    await open();
    fireEvent.change(screen.getByLabelText('Case ID'), { target: { value: 'case-9' } });
    fireEvent.change(screen.getByLabelText('Order and reason'), { target: { value: 'Order 4/2026' } });
    fireEvent.click(screen.getByRole('button', { name: 'Ask for it' }));
    await waitFor(() => expect(POST).toHaveBeenCalledWith('/api/erasure/request', expect.objectContaining({ body: { caseId: 'case-9', reason: 'Order 4/2026' } })));
    cleanup();
    permissions = [{ resource: 'erasure', action: 'approve' }];
    await open();
    expect(screen.queryByText('Ask for an erasure')).not.toBeInTheDocument();
  });
});
