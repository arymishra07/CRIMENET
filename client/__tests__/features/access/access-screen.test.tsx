import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AccessScreen } from '@/features/access/components/access-screen';
import { emergency, grant, requests } from './fixtures';

const api = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn(), DELETE: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ apiClient: api, typedApiClient: api }));
vi.mock('@/lib/hooks/use-can', () => ({ useCan: () => true }));

const DECIDE = '/api/access-requests/{id}/items/{itemId}/decide';

const ok = (data: unknown) => ({ data: { success: true, message: 'ok', data }, response: { status: 200 } });
const refused = (status: number, message: string) => ({ error: { success: false, message }, response: { status } });

type Overrides = Partial<Record<'inbox' | 'mine' | 'grants' | 'emergencies' | 'changes' | 'approvers', unknown>>;

function serve(overrides: Overrides = {}) {
  api.GET.mockImplementation(async (path: string, options?: { params?: { query?: { box: string } } }) => {
    if (path === '/api/access-requests') {
      return options?.params?.query?.box === 'mine'
        ? (overrides.mine ?? ok({ requests: [] }))
        : (overrides.inbox ?? ok({ requests }));
    }
    if (path === '/api/access-requests/grants/mine') return overrides.grants ?? ok({ grants: [grant] });
    if (path === '/api/access/break-glass') return overrides.emergencies ?? ok({ reviews: [emergency] });
    if (path === '/api/nl-query/changes') return overrides.changes ?? ok([]);
    if (path === '/api/cases/{caseId}/approvers') return overrides.approvers ?? ok([]);
    throw new Error(`unexpected GET ${path}`);
  });
}

function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <AccessScreen />
    </QueryClientProvider>,
  );
}

const openTab = (name: RegExp) => fireEvent.click(screen.getByRole('tab', { name }));

describe('Access requests screen', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    serve();
    api.POST.mockResolvedValue(ok({ awaitingSecondApproval: false }));
    api.DELETE.mockResolvedValue(ok(null));
  });

  it('shows who asks, for which case and why, and how far approval has got', async () => {
    show();
    expect(await screen.findByText('Insp. Vikram Sharma')).toBeInTheDocument();
    expect(screen.getByText(/stairwell footage/)).toBeInTheDocument();
    expect(screen.getByText(/Needs two people.*Approved by R\. Iyer/)).toBeInTheDocument();
    expect(api.GET).toHaveBeenCalledWith(
      '/api/access-requests',
      expect.objectContaining({ params: { query: { box: 'inbox' } } }),
    );
  });

  it('offers no decision on a file the caller cannot decide', async () => {
    show();
    await screen.findByText('Insp. Vikram Sharma');
    expect(screen.getByText('Waiting for a second person.')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /^Allow (download|viewing)$/ })).toHaveLength(1);
  });

  it('sends a decision and says that a second person is still needed', async () => {
    api.POST.mockResolvedValue(ok({ awaitingSecondApproval: true }));
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Allow viewing only' }));

    expect(await screen.findByRole('status')).toHaveTextContent('second person has to approve');
    expect(api.POST).toHaveBeenCalledWith(
      DECIDE,
      expect.objectContaining({
        params: { path: { id: 'req-1', itemId: 'item-1' } },
        body: { decision: 'APPROVED_AS_VIEW' },
      }),
    );
  });

  it('will not refuse a file without a reason', async () => {
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Refuse' }));
    const send = screen.getByRole('button', { name: 'Refuse file' });
    expect(send).toBeDisabled();

    fireEvent.change(screen.getByLabelText('Why are you refusing?'), { target: { value: 'Not part of this inquiry' } });
    fireEvent.click(send);
    await waitFor(() =>
      expect(api.POST).toHaveBeenCalledWith(
        DECIDE,
        expect.objectContaining({ body: { decision: 'DENIED', reason: 'Not part of this inquiry' } }),
      ),
    );
  });

  it('shows the server message and no success when a decision is refused', async () => {
    api.POST.mockResolvedValue(refused(409, 'This item has already been decided.'));
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Allow download' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('already been decided');
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('ends the caller\'s own access only after a second press', async () => {
    show();
    await screen.findByText('Insp. Vikram Sharma');
    openTab(/Open to me/);
    fireEvent.click(await screen.findByRole('button', { name: 'Give up access' }));
    expect(api.DELETE).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'End my access' }));
    expect(await screen.findByRole('status')).toHaveTextContent('has ended');
    expect(api.DELETE).toHaveBeenCalledWith(
      '/api/access-requests/grants/{id}',
      expect.objectContaining({ params: { path: { id: 'grant-1' } } }),
    );
  });

  it('shows why emergency records could not be loaded, and no rows', async () => {
    serve({ emergencies: refused(403, 'Only supervisors review emergency access') });
    show();
    openTab(/Emergency access/);

    expect(await screen.findByRole('alert')).toHaveTextContent('Only supervisors review emergency access');
    expect(screen.queryByText(/Arjun Rao/)).not.toBeInTheDocument();
  });

  it('says so when there is nothing, rather than showing an example', async () => {
    serve({ inbox: ok({ requests: [] }) });
    show();
    expect(await screen.findByText('Nothing is waiting for your decision.')).toBeInTheDocument();
    openTab(/My requests/);
    expect(await screen.findByText('You have not asked for any file.')).toBeInTheDocument();
  });

  it('lets an approver decide a change to the graph that an officer proposed', async () => {
    serve({
      changes: ok([
        {
          threadId: 't-1',
          caseId: 'case-1',
          firNumber: 'FIR-9',
          mayApprove: true,
          requestedBy: 'Insp. Vikram Sharma',
          requestedAt: '2026-12-16T05:00:00.000Z',
          proposal: { type: 'LinkPersonToPerson', personAId: 'a', personBId: 'b', reasoning: 'r' },
          resolvedNames: { a: 'Person One', b: 'Person Two' },
          reasoning: 'Asked in the case chat: "record them as associates"',
        },
      ]),
    });
    api.POST.mockResolvedValue(ok({ results: [{ message: 'The change was saved.' }] }));
    show();

    openTab(/Graph changes/);
    expect(await screen.findByText('Record Person One and Person Two as associates.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Approve change' }));

    expect(await screen.findByText('The change was saved.')).toBeInTheDocument();
    expect(api.POST).toHaveBeenCalledWith(
      '/api/nl-query/chat/{threadId}/resume',
      expect.objectContaining({ params: { path: { threadId: 't-1' } }, body: { decision: 'approve' } }),
    );
  });

  it('lets an approver take back their own change but not approve it, and says who can', async () => {
    const proposal = { type: 'LinkPersonToPerson', personAId: 'a', personBId: 'b', reasoning: 'r' };
    serve({
      changes: ok([{ threadId: 't-1', caseId: 'case-1', firNumber: 'FIR-9', mayApprove: false, requestedBy: 'You', requestedAt: '2026-12-16T05:00:00.000Z', proposal, resolvedNames: { a: 'Person One', b: 'Person Two' }, reasoning: 'x' }]),
      approvers: ok([{ name: 'A. Rao', role: 'STATION_HEAD' }]),
    });
    show();
    openTab(/Graph changes/);
    expect(await screen.findByText(/somebody else has to approve it/)).toBeInTheDocument();
    expect(await screen.findByText('Can be approved by A. Rao, Station head (SHO).')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approve change' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Take back' })).toBeInTheDocument();
  });
});
