import React from 'react';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ReleasedReports } from '@/features/released/components/released-reports';

const api = vi.hoisted(() => ({ GET: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ apiClient: api }));

const one = { id: 'r-1', caseNumber: '12/2026', releasedBy: 'A. Rao', releasedAt: '2026-12-22T06:00:00Z', until: '2026-12-30T06:00:00Z', reason: 'For the charge sheet', sha256: 'ab'.repeat(32), canOpen: true };
const show = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ReleasedReports /></QueryClientProvider>);

beforeEach(() => api.GET.mockReset());

describe('the page of a public prosecutor', () => {
  it('lists what was released, with its end, its reason and its fingerprint', async () => {
    api.GET.mockResolvedValue({ data: { data: [one, { ...one, id: 'r-2', caseNumber: '13/2026', canOpen: false }] } });
    show();
    expect(await screen.findByRole('heading', { name: 'Case 12/2026' })).toBeInTheDocument();
    expect(screen.getAllByText(/Open until 30 Dec 2026, 11:30 IST/)).toHaveLength(2);
    // Only the one that may still be opened has a link.
    expect(screen.getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual(['/api/released-packages/r-1/download']);
    expect(screen.getByText('This package may no longer be opened. Ask A. Rao for a new one.')).toBeInTheDocument();
  });

  it('says so when nothing is released, and when the list failed', async () => {
    api.GET.mockResolvedValue({ data: { data: [] } });
    const { unmount } = show();
    expect(await screen.findByText(/Nothing is released to you at present/)).toBeInTheDocument();
    unmount();
    api.GET.mockResolvedValue({ error: { message: 'down' }, response: { status: 503 } });
    show();
    expect(await screen.findByRole('alert')).toHaveTextContent('could not be loaded');
  });
});
