import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { StationScreen } from '@/features/station/components/station-screen';

const api = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn(), PATCH: vi.fn() }));
const may = vi.hoisted(() => ({ rights: [] as string[] }));
vi.mock('@/lib/api/client', () => ({ apiClient: api, typedApiClient: api }));
vi.mock('@/lib/hooks/use-can', () => ({ useCan: (resource: string, action: string) => may.rights.includes(`${resource}:${action}`) }));

const CYBER = ['signInSecurity:read', 'signInSecurity:manage', 'signInSecurity:block', 'stationLog:read'];
const HEAD = ['signInSecurity:read', 'signInSecurity:liftBlock', 'appointment:read', 'appointment:write'];
const account = { id: 'u1', name: 'M. Khan', role: 'INSPECTOR', suspended: false, twoStepOn: true, authenticator: null, openSessions: 1, block: null, isYou: false };
const blocked = { ...account, suspended: true, openSessions: 0, block: { reason: 'The phone was stolen', blockedBy: 'C. Das', blockedAt: '2026-12-23T06:00:00Z' } };
const entry = { seq: '7', at: '2026-12-23T06:00:00Z', officer: 'M. Khan', action: 'READ', outcome: 'DENIED', aboutCase: true, account: null, change: null, ipAddress: '10.0.0.1' };
const post = { id: 'i1', email: 'khan@example.test', name: 'M. Khan', role: 'INSPECTOR', status: 'ACTIVE', invitedAt: '2026-12-01T06:00:00Z', mayChange: true };
let accounts: object[];

const show = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><StationScreen /></QueryClientProvider>);
const row = async (name: string) => within((await screen.findAllByRole('listitem', { name }))[0]!);

beforeEach(() => {
  accounts = [account, { ...account, id: 'me', name: 'C. Das', isYou: true }];
  api.GET.mockReset().mockImplementation(async (path: string) => ({ data: { data: path.endsWith('/log') ? [entry] : path.endsWith('/appointments') ? { roles: ['INSPECTOR', 'UPLOADER'], posts: [post, { ...post, id: 'i2', name: 'S. Head', role: 'STATION_HEAD', mayChange: false }] } : accounts } }));
  for (const method of [api.POST, api.PATCH]) method.mockReset().mockResolvedValue({ data: { message: 'Done by the server.' }, response: { status: 200 } });
});

describe('the station page of the cyber security head', () => {
  beforeEach(() => void (may.rights = CYBER));

  it('blocks an account only with a reason, and offers nothing on the own one', async () => {
    show();
    const khan = await row('M. Khan');
    fireEvent.click(khan.getByRole('button', { name: 'Block' }));
    const send = khan.getByRole('button', { name: 'Block and sign out' });
    fireEvent.change(khan.getByRole('textbox'), { target: { value: 'too short' } });
    expect(send).toBeDisabled();
    fireEvent.change(khan.getByRole('textbox'), { target: { value: 'The phone was stolen' } });
    fireEvent.click(send);
    await waitFor(() => expect(api.POST).toHaveBeenCalledWith('/api/station/sign-in/{id}/block', expect.objectContaining({ params: { path: { id: 'u1' } }, body: { reason: 'The phone was stolen' } })));
    expect(await screen.findByText('Done by the server.')).toBeInTheDocument();
    expect((await row('C. Das')).queryByRole('button')).not.toBeInTheDocument();
  });

  it('asks for a new authenticator, and says why the server refused', async () => {
    api.POST.mockResolvedValue({ error: { message: 'Confirm it is you' }, response: { status: 403 } });
    show();
    const khan = await row('M. Khan');
    fireEvent.click(khan.getByRole('button', { name: 'New authenticator' }));
    fireEvent.change(khan.getByRole('textbox'), { target: { value: 'The phone was stolen' } });
    fireEvent.click(khan.getByRole('checkbox'));
    fireEvent.click(khan.getByRole('button', { name: 'Ask for it' }));
    expect(await khan.findByRole('alert')).toHaveTextContent('Confirm it is you');
    expect(api.POST.mock.calls[0]![1].body).toEqual({ reason: 'The phone was stolen', signOutNow: true });
  });

  it('cannot lift a block or fill a post, and reads the log', async () => {
    accounts = [blocked];
    show();
    const khan = await row('M. Khan');
    expect(khan.getByText(/Blocked by C. Das/)).toHaveTextContent('The phone was stolen');
    expect(khan.queryByRole('button', { name: 'Lift the block' })).not.toBeInTheDocument();
    expect(khan.queryByRole('button', { name: 'Block' })).not.toBeInTheDocument();
    expect(screen.queryByText('Posts of the station')).not.toBeInTheDocument();
    expect(await screen.findByText('M. Khan: Read (in a case). Denied')).toBeInTheDocument();
  });
});

describe('the station page of the station head', () => {
  beforeEach(() => void (may.rights = HEAD));

  it('lifts a block and leaves the rest of the sign-in security to its head', async () => {
    accounts = [blocked];
    show();
    const khan = await row('M. Khan');
    expect(khan.queryByRole('button', { name: 'Sign out everywhere' })).not.toBeInTheDocument();
    fireEvent.click(khan.getByRole('button', { name: 'Lift the block' }));
    fireEvent.change(khan.getByRole('textbox'), { target: { value: 'The phone was found' } });
    fireEvent.click(khan.getByRole('button', { name: 'Lift the block' }));
    await waitFor(() => expect(api.POST).toHaveBeenCalledWith('/api/station/sign-in/{id}/lift-block', expect.objectContaining({ body: { reason: 'The phone was found' } })));
    expect(screen.queryByText('Log of the station')).not.toBeInTheDocument();
  });

  it('appoints, changes and ends posts, but not one an administrator fills', async () => {
    accounts = [];
    show();
    const form = within(await screen.findByRole('form', { name: 'Appoint somebody' }));
    fireEvent.change(form.getByLabelText('Email address'), { target: { value: ' new@example.test ' } });
    fireEvent.change(form.getByLabelText('Designation'), { target: { value: 'UPLOADER' } });
    fireEvent.click(form.getByRole('button', { name: 'Appoint' }));
    await waitFor(() => expect(api.POST).toHaveBeenCalledWith('/api/station/appointments', expect.objectContaining({ body: { email: 'new@example.test', role: 'UPLOADER' } })));
    const khan = await row('M. Khan');
    fireEvent.change(khan.getByLabelText('Designation of M. Khan'), { target: { value: 'UPLOADER' } });
    fireEvent.click(khan.getByRole('button', { name: 'Change' }));
    await waitFor(() => expect(api.PATCH).toHaveBeenCalledWith('/api/station/appointments/{id}/role', expect.objectContaining({ params: { path: { id: 'i1' } }, body: { role: 'UPLOADER' } })));
    fireEvent.click(khan.getByRole('button', { name: 'Take away' }));
    fireEvent.click(khan.getByRole('button', { name: 'Take away the access of M. Khan' }));
    await waitFor(() => expect(api.POST).toHaveBeenCalledWith('/api/station/appointments/{id}/revoke', expect.anything()));
    expect((await row('S. Head')).queryByRole('button')).not.toBeInTheDocument();
  });
});
