import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AccountList, InvitationList } from '@/features/admin/components/account-lists';

const api = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ apiClient: api, typedApiClient: api }));
vi.mock('@/features/auth/lib/auth-client', () => ({ useSession: () => ({ data: { user: { id: 'me' } } }) }));

const account = (id: string, name: string) => ({
  id, name, email: `${id}@example.test`, role: 'INSPECTOR', stationName: 'North station',
  suspended: false, twoStepOn: false, openSessions: 1,
});
const invitation = (id: string, status: string) => ({
  id, email: `${id}@example.test`, role: 'ANALYST', policeStationId: null, status, expiresAt: '2099-01-01T00:00:00Z',
});
const ok = (data: unknown) => ({ data: { data }, response: { status: 200 } });

const show = (node: React.ReactElement) =>
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{node}</QueryClientProvider>);

beforeEach(() => {
  api.GET.mockReset();
  api.POST.mockReset();
});

describe('Users screen', () => {
  it('lists the accounts and offers no action on your own', async () => {
    api.GET.mockResolvedValue(ok({ data: [account('me', 'Admin Person'), account('u2', 'Other Person')], total: 2 }));
    show(<AccountList />);
    expect(await screen.findByText('Other Person')).toBeInTheDocument();
    expect(screen.getByText('This is you')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Suspend' })).toHaveLength(1);
  });

  it('resets a lost authenticator only with a reason', async () => {
    api.GET.mockResolvedValue(ok({ data: [{ ...account('u2', 'Other Person'), twoStepOn: true }, account('u3', 'Third Person')], total: 2 }));
    api.POST.mockResolvedValue({ response: { status: 200 } });
    const ask = vi.spyOn(window, 'prompt').mockReturnValueOnce(null).mockReturnValueOnce('Lost phone, checked in person');
    show(<AccountList />);
    // Only the account that has one.
    const reset = await screen.findByRole('button', { name: 'Reset two-step' });
    fireEvent.click(reset);
    expect(api.POST).not.toHaveBeenCalled();
    fireEvent.click(reset);
    await waitFor(() => expect(api.POST).toHaveBeenCalledWith('/api/users/{id}/reset-second-factor', expect.objectContaining({
      params: { path: { id: 'u2' } }, body: { reason: 'Lost phone, checked in person' },
    })));
    ask.mockRestore();
  });

  it('shows the state of each authenticator, and asks one account for a new one only with a reason', async () => {
    const authenticator = { setUpAt: null, setUpBefore: '2026-12-23T12:00:00Z', dueAt: '2027-06-21T12:00:00Z', state: 'overdue' };
    api.GET.mockResolvedValue(ok({ data: [{ ...account('u2', 'Other Person'), twoStepOn: true, authenticator }, account('u3', 'Third Person')], total: 2 }));
    api.POST.mockResolvedValue(ok({ accounts: 1, ownAccountLeftOut: false }));
    show(<AccountList />);
    expect(await screen.findByText(/set up before 23 Dec 2026, 17:30 IST, change by 21 Jun 2027, 17:30 IST/)).toBeInTheDocument();
    expect(screen.getByText('Authenticator overdue')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'New authenticator' }));
    const send = await screen.findByRole('button', { name: 'Ask for it' });
    fireEvent.change(screen.getByLabelText(/Reason/), { target: { value: ' too short ' } });
    expect(send).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/Reason/), { target: { value: 'Phone was stolen' } });
    fireEvent.click(send);
    await waitFor(() => expect(api.POST).toHaveBeenCalledWith('/api/users/demand-new-authenticator', expect.objectContaining({
      body: { userId: 'u2', reason: 'Phone was stolen', signOutNow: false },
    })));
  });

  it('asks a whole station, and signs out at once only when that is chosen', async () => {
    api.GET.mockImplementation(async (path: string) => ok({ data: path === '/api/users' ? [] : [{ id: 'ps-1', name: 'North' }], total: 0 }));
    api.POST.mockResolvedValue({ error: { message: 'Confirm it is you' }, response: { status: 403 } });
    show(<AccountList />);
    fireEvent.click(await screen.findByRole('button', { name: 'New authenticators for a station' }));
    await screen.findByRole('option', { name: 'North' });
    fireEvent.change(screen.getByLabelText(/Reason/), { target: { value: 'Phones were stolen' } });
    expect(screen.getByRole('button', { name: 'Ask for it' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/Police station/), { target: { value: 'ps-1' } });
    fireEvent.click(screen.getByLabelText(/Now: sign them out/));
    fireEvent.click(screen.getByRole('button', { name: 'Ask for it' }));
    await waitFor(() => expect(api.POST.mock.calls[0]![1].body).toEqual({ policeStationId: 'ps-1', reason: 'Phones were stolen', signOutNow: true }));
    // Refused: the window stays open with what was typed.
    expect(await screen.findByRole('alert')).toHaveTextContent('Confirm it is you');
    expect(screen.getByLabelText(/Reason/)).toHaveValue('Phones were stolen');
  });

  it('says the list failed instead of saying there is nobody', async () => {
    api.GET.mockResolvedValue({ error: { message: 'Forbidden' }, response: { status: 403 } });
    show(<AccountList />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Forbidden');
  });

  it('calls an invitation waiting only while it is unused', async () => {
    api.GET.mockResolvedValue(ok([invitation('waiting', 'PENDING'), invitation('used', 'ACTIVE'), invitation('withdrawn', 'REVOKED')]));
    show(<InvitationList />);
    expect(await screen.findByText('waiting@example.test')).toBeInTheDocument();
    expect(screen.queryByText('used@example.test')).not.toBeInTheDocument();
    expect(screen.queryByText('withdrawn@example.test')).not.toBeInTheDocument();
  });
});
