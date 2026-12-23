import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ChainIntegrityCard } from '@/features/security/components/overview/chain-integrity-card';
import { apiClient } from '@/lib/api/client';

vi.mock('@/lib/api/client', () => ({ apiClient: { GET: vi.fn() } }));

const get = vi.mocked(apiClient.GET) as unknown as ReturnType<typeof vi.fn>;

function answer(verify: () => unknown) {
  get.mockImplementation(async (path: string) => {
    if (path === '/api/audit/stats') return { data: { data: { chainIntegrity: { latestSeq: 12, lastCheck: null } } } };
    return verify();
  });
}

function renderCard() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ChainIntegrityCard />
    </QueryClientProvider>,
  );
}

const check = () => fireEvent.click(screen.getByRole('button', { name: /Check the audit log now/i }));
const status = () => screen.getByRole('status');

describe('ChainIntegrityCard', () => {
  beforeEach(() => {
    get.mockReset(); // braces matter: a returned function would be run as teardown
  });

  it('claims nothing before a check has run', async () => {
    answer(() => ({ error: {} }));
    renderCard();
    expect(await screen.findByText('Newest entry: #12')).toBeInTheDocument();
    expect(status()).toHaveTextContent('Not checked yet');
    expect(screen.queryByText('Chain intact')).not.toBeInTheDocument();
  });

  it('reports intact only when the server says valid', async () => {
    answer(() => ({ data: { data: { status: 'valid', checkedCount: 12, failures: [], checkedAt: '2026-12-16T04:00:00Z' } } }));
    renderCard();
    check();
    await waitFor(() => expect(status()).toHaveTextContent('Chain intact'));
    expect(status()).toHaveTextContent('12 entries');
  });

  it('shows where the chain is broken', async () => {
    answer(() => ({ data: { data: { status: 'invalid', checkedCount: 12, failures: [{ seq: 4, type: 'content' }], checkedAt: '2026-12-16T04:00:00Z' } } }));
    renderCard();
    check();
    await waitFor(() => expect(status()).toHaveTextContent('Chain broken'));
    expect(screen.getByText('Entry #4: content does not match its hash')).toBeInTheDocument();
  });

  it.each([
    [{ available: true, checked: 3, mismatched: [] }, 'Matches all 3 daily records on the ledger.'],
    [{ available: false, checked: 0, mismatched: [] }, 'were not compared'],
    [{ available: true, checked: 3, mismatched: ['1-40'] }, 'Entries 1-40 no longer match'],
  ])('says how the log compares with the ledger (%o)', async (anchored, note) => {
    answer(() => ({ data: { data: { status: 'valid', checkedCount: 12, failures: [], anchored, checkedAt: '2026-12-16T04:00:00Z' } } }));
    renderCard();
    check();
    expect(await screen.findByText(new RegExp(note))).toBeInTheDocument();
  });

  it.each([
    ['an error response', () => ({ error: { message: 'down' } })],
    ['a network failure', () => Promise.reject(new Error('offline'))],
    ['an answer without a status', () => ({ data: { data: {} } })],
  ])('says it could not check on %s', async (_name, reply) => {
    answer(reply);
    renderCard();
    check();
    await waitFor(() => expect(status()).toHaveTextContent('Could not check'));
    expect(screen.queryByText('Chain intact')).not.toBeInTheDocument();
  });
});
