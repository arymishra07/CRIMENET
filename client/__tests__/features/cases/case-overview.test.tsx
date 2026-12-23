import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CaseOverview } from '@/features/cases/components/overview/case-overview';

const api = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ apiClient: api, typedApiClient: api }));

const overview = {
  case: {
    id: 'case-1',
    firNumber: '77',
    firYear: 2026,
    offenseType: 'Theft',
    narrative: 'A stored narrative.',
    status: 'OPEN',
    classification: 'ROUTINE',
    legalHold: false,
    occurredAt: '2026-03-01T04:30:00Z',
    registeredAt: 'not-a-date',
    updatedAt: '2026-03-02T04:30:00Z',
    policeStation: null,
  },
  offenceSections: [],
  officers: [],
  people: { total: 1, items: [{ key: 'protected-1', personId: null, name: null, aliases: [], roles: ['VICTIM'], protected: true }] },
  phones: null,
  accounts: { total: 0, items: [] },
  vehicles: { total: 0, items: [] },
  linkedCases: { total: 0, items: [] },
  evidence: { total: 0, byStatus: {} },
  pendingReviews: null,
  journal: { total: 0, items: [] },
};

function answer(status: number, body: unknown) {
  return status < 400
    ? { data: { data: body }, response: { status } }
    : { error: { message: body }, response: { status } };
}

function serve(overviewAnswer: unknown) {
  api.GET.mockImplementation(async (path: string) =>
    path === '/api/me/permissions'
      ? answer(200, [{ resource: 'case', action: 'update' }])
      : overviewAnswer,
  );
}

function renderOverview() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <CaseOverview caseId="case-1" />
    </QueryClientProvider>,
  );
}

describe('CaseOverview', () => {
  beforeEach(() => {
    api.GET.mockReset();
    api.POST.mockReset();
  });

  it('reports a refused or failed request instead of an empty case', async () => {
    serve(answer(403, 'Forbidden'));
    renderOverview();
    expect(await screen.findByRole('alert')).toHaveTextContent('You do not have access to this case');
    expect(screen.queryByText(/No person is linked/)).toBeNull();
    expect(screen.queryByText(/No journal entry/)).toBeNull();
  });

  it('keeps "not permitted", "none stored" and "protected" apart', async () => {
    serve(answer(200, overview));
    renderOverview();
    expect(await screen.findByText('Protected identity (withheld)')).toBeInTheDocument();
    expect(within(screen.getByRole('group', { name: 'Phones' })).getByText('Your role cannot see this.')).toBeInTheDocument();
    expect(within(screen.getByRole('group', { name: 'Accounts' })).getByText(/No transactions are imported/)).toBeInTheDocument();
    expect(screen.getByText('No officer is assigned.')).toBeInTheDocument();
    expect(screen.getByText('Police station not recorded')).toBeInTheDocument();
    expect(within(screen.getByText('Registered').closest('div')!.parentElement!).getByText('Not recorded')).toBeInTheDocument();
    expect(screen.getByText(/written case brief is not available/i)).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/Invalid Date|\[object Object\]|sha256|\d+%/i);
  });

  it('does not add a journal entry the server refused', async () => {
    serve(answer(200, overview));
    api.POST.mockResolvedValue(answer(500, 'Write failed'));
    renderOverview();
    fireEvent.click(await screen.findByRole('button', { name: /Add entry/ }));
    fireEvent.change(screen.getByLabelText('Entry text'), { target: { value: 'Seen at the gate' } });
    fireEvent.click(screen.getByRole('button', { name: /Save entry/ }));
    expect(await screen.findByText('Not saved: Write failed')).toBeInTheDocument();
    expect(screen.getByText('Entries: 0')).toBeInTheDocument();
    expect(screen.getByLabelText('Entry text')).toHaveValue('Seen at the gate');
  });
});
