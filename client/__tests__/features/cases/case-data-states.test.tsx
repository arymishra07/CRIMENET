import React from 'react';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CasesWorkbench } from '@/features/cases/components/workbench/cases-workbench';
import { ReviewTab } from '@/features/cases/components/tabs/review-tab';

const api = vi.hoisted(() => ({ GET: vi.fn(), PATCH: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ apiClient: api, typedApiClient: api }));
vi.mock('@/features/auth/lib/auth-client', () => ({ useSession: () => ({ data: null, isPending: false }) }));

function renderWithClient(ui: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

describe('failed requests are not shown as empty lists', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    api.GET.mockReset();
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('case list', async () => {
    api.GET.mockResolvedValue({ error: { message: 'down' }, response: { status: 500 } });
    renderWithClient(<CasesWorkbench />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Cases could not be loaded');
    expect(screen.queryByText('Investigation Workbench Ready')).toBeNull();
    expect(screen.queryByText(/Showing 0 of/)).toBeNull();
  });

  it('identity matches', async () => {
    fetchMock.mockResolvedValue(reply(500, { message: 'down' }));
    renderWithClient(<ReviewTab caseId="case-1" />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Identity matches could not be loaded');
    expect(screen.queryByText(/No pending identity matches/)).toBeNull();
  });

  it('lists only this case from the matches the server returns', async () => {
    const match = (id: string, caseId: string, name: string) => ({
      id,
      caseId,
      confidenceScore: 0.5,
      sourcePerson: { fullName: name },
      candidatePerson: { fullName: 'Other record' },
    });
    fetchMock.mockResolvedValue(
      reply(200, { data: { total: 2, candidates: [match('1', 'case-1', 'Mine'), match('2', 'case-2', 'Theirs')] } }),
    );
    renderWithClient(<ReviewTab caseId="case-1" />);
    expect(await screen.findByText('Merge Mine into Other record?')).toBeInTheDocument();
    expect(screen.queryByText(/Theirs/)).toBeNull();
  });
});
