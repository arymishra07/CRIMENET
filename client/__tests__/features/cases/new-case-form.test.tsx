import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NewCaseForm } from '@/features/cases/components/new-case/new-case-form';

const api = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }));
const push = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/client', () => ({ apiClient: api, typedApiClient: api }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));
vi.mock('@/features/auth/lib/auth-client', () => ({
  useSession: () => ({ data: { user: { role: 'INSPECTOR', policeStationId: 'station-1' } }, isPending: false }),
}));

function serve() {
  api.GET.mockImplementation(async (path: string) => {
    const data: Record<string, unknown> = {
      '/api/me/permissions': [{ resource: 'case', action: 'create' }],
      '/api/police-stations': { data: [{ id: 'station-1', name: 'Test Station' }], totalPages: 1 },
      '/api/offences': [{ id: 'sec-1', act: 'BNS', code: '303', title: 'Theft' }],
    };
    return { data: { data: data[path] }, response: { status: 200 } };
  });
}

function renderForm() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <NewCaseForm />
    </QueryClientProvider>,
  );
}

const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

async function fill() {
  renderForm();
  await screen.findByDisplayValue('Test Station');
  type('FIR number', '12');
  type('FIR year', '2026');
  type('Offence type', 'Theft');
  type('Narrative', 'A bag was taken.');
  type('Occurred at (IST)', '2026-03-01T10:00');
  type('Registered at (IST)', '2026-03-01T12:00');
}

const submit = () => fireEvent.click(screen.getByRole('button', { name: 'Register case' }));

describe('NewCaseForm', () => {
  beforeEach(() => {
    api.GET.mockReset();
    api.POST.mockReset();
    push.mockReset();
    serve();
  });

  it('sends what was typed, with IST times as UTC, and opens the new case', async () => {
    api.POST.mockResolvedValue({ data: { data: { id: 'case-9' } }, response: { status: 201 } });
    await fill();
    fireEvent.click(await screen.findByLabelText('BNS 303: Theft'));
    submit();
    await waitFor(() => expect(push).toHaveBeenCalledWith('/cases/case-9'));
    expect(api.POST.mock.calls[0]![0]).toBe('/api/cases');
    expect(api.POST.mock.calls[0]![1].body).toEqual({
      firNumber: '12',
      firYear: 2026,
      policeStationId: 'station-1',
      offenseType: 'Theft',
      narrative: 'A bag was taken.',
      occurredAt: '2026-03-01T04:30:00.000Z',
      registeredAt: '2026-03-01T06:30:00.000Z',
      classification: 'ROUTINE',
      offenceSectionIds: ['sec-1'],
    });
  });

  it('sends the place of the offence, and refuses one that cannot be right', async () => {
    api.POST.mockResolvedValue({ data: { data: { id: 'case-9' } }, response: { status: 201 } });
    await fill();
    const place = 'Place, latitude and longitude (if known)';
    type(place, 'near the station');
    submit();
    expect(screen.getByRole('alert')).toHaveTextContent('Give the place as latitude and longitude, for example 28.70410, 77.10250.');
    type(place, '77.1025, 28.7041');
    submit();
    expect(screen.getByRole('alert')).toHaveTextContent('Latitude comes first in the place');
    expect(api.POST).not.toHaveBeenCalled();
    type(place, ' 28.7041, 77.1025 ');
    submit();
    await waitFor(() => expect(push).toHaveBeenCalledWith('/cases/case-9'));
    expect(api.POST.mock.calls[0]![1].body).toMatchObject({ latitude: 28.7041, longitude: 77.1025 });
  });

  it('does not send an incomplete case', async () => {
    renderForm();
    await screen.findByDisplayValue('Test Station');
    submit();
    expect(screen.getByRole('alert')).toHaveTextContent('Fill in the FIR number');
    expect(api.POST).not.toHaveBeenCalled();
  });

  it('shows the field errors the server sent, in words, and stays on the form', async () => {
    api.POST.mockResolvedValue({
      error: { message: 'Validation failed', details: { firNumber: ['FIR number is required'] } },
      response: { status: 400 },
    });
    await fill();
    submit();
    expect(await screen.findByRole('alert')).toHaveTextContent('Validation failed (firNumber: FIR number is required)');
    expect(push).not.toHaveBeenCalled();
  });
});
