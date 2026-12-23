import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LedgerExplorer } from '@/features/security/components/ledger/ledger-explorer';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { apiClient } from '@/lib/api/client';

vi.mock('@/lib/api/client', () => ({ apiClient: { GET: vi.fn(), POST: vi.fn() } }));

const get = vi.mocked(apiClient.GET) as unknown as ReturnType<typeof vi.fn>;

const history = {
  data: {
    data: {
      transactions: [
        {
          seq: 7,
          id: 'tx-1',
          type: 'EVIDENCE_HASH',
          resource_type: 'EvidenceFile',
          resource_id: 'EVID-1',
          payload_hash: '11112222333344445555666677778888',
          entry_hash: 'aaaabbbbccccddddeeeeffff00001111',
          created_at: '2026-09-24T10:00:00Z',
        },
      ],
    },
  },
};

function answers(overrides: Record<string, () => unknown> = {}) {
  get.mockImplementation(async (path: string) => {
    if (overrides[path]) return overrides[path]!();
    if (path === '/api/ledger/tx-history') return history;
    if (path === '/api/ledger/proof/{id}') {
      return { data: { data: { entry: { prevHash: '00', entryHash: 'aa', signature: 'sig', signerKeyId: 'k1' }, merkleProof: null, checkpointRoot: null } } };
    }
    return { error: { message: 'unexpected' } };
  });
}

function renderExplorer() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <LedgerExplorer />
    </QueryClientProvider>,
  );
}

describe('LedgerExplorer Component', () => {
  beforeEach(() => {
    get.mockReset();
    answers();
  });

  it('claims nothing about integrity before a check has run', async () => {
    renderExplorer();
    expect(screen.getByRole('heading', { name: 'Ledger chain' })).toBeInTheDocument();
    expect(await screen.findByText('EVID-1')).toBeInTheDocument();
    expect(screen.getByText('Evidence file')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Not checked yet');
    expect(screen.getByText('Not checked')).toBeInTheDocument();
    expect(screen.queryByText('Verified')).not.toBeInTheDocument();
  });

  it('counts and filters by category and search', async () => {
    renderExplorer();
    await screen.findByText('EVID-1');
    expect(screen.getByRole('button', { name: 'All (1)' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Warrants (0)' }));
    expect(screen.getByText('No entries match the current filters.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Evidence (1)' }));
    fireEvent.change(screen.getByPlaceholderText(/Filter by ID, hash, seq, case/i), { target: { value: 'nothing' } });
    expect(screen.queryByText('EVID-1')).not.toBeInTheDocument();
  });

  it('says the ledger could not be read instead of showing an empty ledger', async () => {
    answers({ '/api/ledger/tx-history': () => ({ error: { message: 'down' } }) });
    renderExplorer();
    expect(await screen.findByRole('alert')).toHaveTextContent('could not be read');
  });

  it('shows an entry as verified only when the ledger says so', async () => {
    answers({ '/api/ledger/verify-entry/{id}': () => ({ data: { data: { valid: true } } }) });
    renderExplorer();
    fireEvent.click(await screen.findByRole('button', { name: 'Verify' }));
    expect(await screen.findByText('Verified')).toBeInTheDocument();
  });

  it.each([
    ['an error response', () => ({ error: { message: 'down' } })],
    ['a network failure', () => Promise.reject(new Error('offline'))],
    ['an answer without a result', () => ({ data: { data: {} } })],
  ])('never shows verified on %s', async (_name, reply) => {
    answers({ '/api/ledger/verify-entry/{id}': reply, '/api/ledger/verify-chain': reply });
    renderExplorer();
    fireEvent.click(await screen.findByRole('button', { name: 'Verify' }));
    expect(await screen.findByText('Could not check')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Check the whole chain/i }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Could not check'));
    expect(screen.queryByText('Verified')).not.toBeInTheDocument();
  });

  it('reports a failed entry and a broken chain', async () => {
    answers({
      '/api/ledger/verify-entry/{id}': () => ({ data: { data: { valid: false, reason: 'its signature does not verify' } } }),
      '/api/ledger/verify-chain': () => ({ data: { data: { intact: false, checkedCount: 3, reason: 'Entry 4: it does not follow the entry before it' } } }),
    });
    renderExplorer();
    fireEvent.click(await screen.findByRole('button', { name: 'Verify' }));
    expect(await screen.findByText('Failed')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Check the whole chain/i }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Chain broken'));
  });

  it('opens the proof and says when no checkpoint covers the entry', async () => {
    renderExplorer();
    fireEvent.click(await screen.findByRole('button', { name: /Proof/i }));
    expect(await screen.findByText(/Merkle Inclusion Proof/i)).toBeInTheDocument();
    expect(await screen.findByText('No checkpoint covers this entry yet.')).toBeInTheDocument();
  });
});
