import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FindFile } from '@/features/access/components/find-file';

const api = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ apiClient: api, typedApiClient: api }));

const ok = (data: unknown) => ({ data: { success: true, message: 'ok', data }, response: { status: 200 } });

const hit = {
  evidenceFileId: 'file-9',
  exists: true,
  originatingStationId: 'ps-2',
  originatingStationName: 'North Station',
  offenceCategory: 'THEFT',
  yearRange: { from: 2025, to: 2025 },
  requestAccessAction: '/api/access-requests?targetEvidence=file-9',
  dutyDeskContact: null,
};

async function searchFor(words: string) {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <FindFile />
    </QueryClientProvider>,
  );
  fireEvent.change(await screen.findByLabelText('Case'), { target: { value: 'case-1' } });
  fireEvent.change(screen.getByLabelText(/Words or number/), { target: { value: words } });
  fireEvent.click(screen.getByRole('button', { name: 'Search' }));
}

describe('Find a file', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.GET.mockResolvedValue(ok({ data: [{ id: 'case-1', firNumber: '12', firYear: 2026 }], total: 1 }));
    api.POST.mockImplementation(async (path: string) =>
      path === '/api/search/cross-scope' ? ok({ hits: [hit], budgetRemaining: 49 }) : ok({ id: 'req-1' }),
    );
  });

  it('shows only where the file is held, then sends a request with a reason', async () => {
    await searchFor('9812345678');
    expect(await screen.findByText('A file at North Station')).toBeInTheDocument();
    expect(screen.getByText('Theft case, 2025')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Ask for this file' }));
    const send = screen.getByRole('button', { name: 'Send request' });
    expect(send).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Why do you need it?'), {
      target: { value: 'The number appears in my own case file.' },
    });
    fireEvent.click(send);

    expect(await screen.findByText(/Request sent/)).toBeInTheDocument();
    expect(api.POST).toHaveBeenLastCalledWith(
      '/api/access-requests',
      expect.objectContaining({
        body: expect.objectContaining({
          linkedCaseId: 'case-1',
          items: [{ evidenceFileId: 'file-9', requestedLevel: 'VIEW' }],
        }),
      }),
    );
  });

  it('will not search for less than four characters', async () => {
    await searchFor('abc');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Search' })).toBeDisabled());
    expect(api.POST).not.toHaveBeenCalled();
  });

  it('says so when the daily searches are used up', async () => {
    api.POST.mockResolvedValue({
      error: { success: false, message: 'All 50 searches of other cases for today are used.' },
      response: { status: 429 },
    });
    await searchFor('9812345678');
    expect(await screen.findByRole('alert')).toHaveTextContent('for today are used');
  });
});
