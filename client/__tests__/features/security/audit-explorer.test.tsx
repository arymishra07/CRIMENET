import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuditExplorer } from '@/features/security/components/explorer/audit-explorer';

const { GET } = vi.hoisted(() => ({ GET: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ apiClient: { GET }, typedApiClient: { GET } }));

const answer = (data: unknown[], total = data.length) => ({ data: { data: { data, total } }, response: { status: 200 } });
const entry = {
  id: 'log1', seq: 4, actorType: 'USER', action: 'READ', outcome: 'SUCCESS', requestId: 'r1',
  resourceType: 'case', entryHash: 'abcdef1234', createdAt: '2026-12-16T04:00:00Z',
};

const show = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AuditExplorer />
    </QueryClientProvider>,
  );

beforeEach(() => GET.mockReset());

describe('Audit entries', () => {
  it('says the log failed to load instead of showing an empty one, and tries again', async () => {
    GET.mockResolvedValue({ error: { message: 'The database is not reachable.' }, response: { status: 503 } });
    show();
    expect(await screen.findByRole('alert')).toHaveTextContent('The audit log could not be loaded');
    expect(screen.getByRole('alert')).toHaveTextContent('The database is not reachable.');
    expect(screen.queryByText(/No audit entry|No matching/)).not.toBeInTheDocument();
    GET.mockResolvedValue(answer([]));
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('No audit entry has been recorded yet.')).toBeInTheDocument();
  });

  it('claims no verified chain and offers no unsigned export', async () => {
    GET.mockResolvedValue(answer([entry], 90));
    show();
    expect(await screen.findByText(/the log holds 90 entries/)).toBeInTheDocument();
    expect(screen.queryByText(/verified|append-only/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /export/i })).not.toBeInTheDocument();
  });

  it('does not send a kind of actor to the server as an account id', async () => {
    GET.mockResolvedValue(answer([entry]));
    show();
    await screen.findByText(/Showing 1 of 1 loaded/);
    fireEvent.click(screen.getByRole('button', { name: 'SYSTEM' }));
    expect(screen.getByText(/Showing 0 of 1 loaded/)).toBeInTheDocument();
    for (const [, options] of GET.mock.calls) {
      expect((options as { params: { query: object } }).params.query).not.toHaveProperty('userId');
    }
  });
});
