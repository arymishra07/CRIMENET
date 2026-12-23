import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NewCaseForm } from '@/features/cases/components/new-case/new-case-form';

const api = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn(), DELETE: vi.fn() }));
const push = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/client', () => ({ apiClient: api, typedApiClient: api }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));
vi.mock('@/features/auth/lib/auth-client', () => ({
  useSession: () => ({ data: { user: { role: 'INSPECTOR', policeStationId: 'station-1' } }, isPending: false }),
}));

const same = (name: string, value: string, more = {}) => ({ name, status: 'same', value, file: value, picture: value, page: 1, ...more });
const fir = {
  fields: [
    same('firNumber', '0042'), same('year', '2026'),
    same('registeredAt', '05/02/2026 18:30', { localTime: '2026-02-05T18:30' }),
    same('occurredFrom', '04/02/2026 21:00', { localTime: '2026-02-04T21:00' }),
  ],
  missing: [], narrative: 'A bag was taken.',
};
const intake = {
  id: 'fir-1', fileName: 'fir.pdf', mimeType: 'application/pdf', sizeBytes: 10, sha256: 'a'.repeat(64),
  uploadedAt: '2026-12-21T04:00:00.000Z', expiresAt: '2026-12-24T04:00:00.000Z', scanState: 'CLEAN', locked: false,
  readState: 'READ', readError: null, textCheck: { fir },
};
let answers: Record<string, unknown>;

beforeEach(() => {
  push.mockReset();
  api.DELETE.mockReset().mockResolvedValue({ data: { data: { id: 'fir-1' } }, response: { status: 200 } });
  answers = {
    '/api/me/permissions': [{ resource: 'case', action: 'create' }],
    '/api/police-stations': { data: [{ id: 'station-1', name: 'Test Station' }], totalPages: 1 },
    '/api/offences': [{ id: 'sec-1', act: 'BNS', code: '303', title: 'Theft' }],
    '/api/fir-intakes': { items: [] },
    '/api/fir-intakes/{id}': intake,
  };
  api.GET.mockReset().mockImplementation(async (path: string) => ({ data: { data: answers[path] }, response: { status: 200 } }));
  api.POST.mockReset().mockImplementation(async (path: string) =>
    ({ data: { data: path === '/api/cases' ? { id: 'case-9' } : { ...intake, readState: 'WAITING', textCheck: null } }, response: { status: 201 } }));
});
afterEach(cleanup);

async function open() {
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><NewCaseForm /></QueryClientProvider>);
  await screen.findByDisplayValue('Test Station');
}
const give = () => fireEvent.change(screen.getByLabelText(/FIR file/), { target: { files: [new File(['x'], 'fir.pdf', { type: 'application/pdf' })] } });
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const submit = () => fireEvent.click(screen.getByRole('button', { name: 'Register case' }));
const sentCase = () => api.POST.mock.calls.find(([path]) => path === '/api/cases')?.[1].body;

describe('an FIR given before its case', () => {
  it('fills the form in, asks for every value to be confirmed, and becomes the FIR of the case', async () => {
    await open();
    give();
    expect(await screen.findByText(/Filled in from/)).toBeInTheDocument();
    expect(screen.getByText(/FIR of this case:/)).toHaveTextContent('on record since 21 Dec 2026');
    expect(screen.getByLabelText('FIR number')).toHaveValue('0042');
    type('Offence type', 'Theft');
    submit();
    expect(screen.getByRole('alert')).toHaveTextContent('Read each value back');
    expect(sentCase()).toBeUndefined();
    for (const box of within(screen.getByRole('group', { name: /Read each value back/ })).getAllByRole('checkbox')) fireEvent.click(box);
    submit();
    await waitFor(() => expect(push).toHaveBeenCalledWith('/cases/case-9'));
    expect(sentCase()).toMatchObject({ fir: { intakeId: 'fir-1', filledInByHand: false }, readBack: { evidenceFileId: 'fir-1' } });
  });

  it('opens its pages at the address of the waiting FIR', async () => {
    URL.createObjectURL = vi.fn(() => 'blob:page');
    URL.revokeObjectURL = vi.fn();
    await open();
    give();
    answers['/api/fir-intakes/{id}/pages/{page}'] = {};
    fireEvent.click(await screen.findByRole('button', { name: 'View file' }));
    await waitFor(() => expect(api.GET).toHaveBeenCalledWith('/api/fir-intakes/{id}/pages/{page}', expect.objectContaining({ params: { path: { id: 'fir-1', page: '1' } } })));
    expect(api.GET.mock.calls.some(([path]) => path === '/api/evidence/{id}/viewer-session')).toBe(false);
  });

  it('does not hold the officer up while it is read', async () => {
    answers['/api/fir-intakes/{id}'] = { ...intake, readState: 'WAITING', textCheck: null };
    await open();
    give();
    expect(await screen.findByText('Reading the FIR...')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Fill in the form yourself' }));
    type('FIR number', '12');
    type('Offence type', 'Theft');
    type('Narrative', 'A bag was taken.');
    type('Occurred at (IST)', '2026-03-01T10:00');
    type('Registered at (IST)', '2026-03-01T12:00');
    submit();
    await waitFor(() => expect(push).toHaveBeenCalled());
    expect(sentCase()).toMatchObject({ firNumber: '12', fir: { intakeId: 'fir-1', filledInByHand: true } });
    expect(sentCase()).not.toHaveProperty('readBack');
  });

  it.each([
    ['ERROR', 'It could not be read.'],
    ['LOCKED', 'no virus scan has cleared it'],
    ['READ', 'No values were found'],
  ])('says why the form is empty when the reading ended as %s', async (readState, words) => {
    answers['/api/fir-intakes/{id}'] = { ...intake, readState, textCheck: null };
    await open();
    give();
    expect(await screen.findByText(new RegExp(words))).toBeInTheDocument();
    expect(screen.getByLabelText('FIR number')).toHaveValue('');
  });

  it('lists one given earlier, to use or to remove', async () => {
    answers['/api/fir-intakes'] = { items: [intake] };
    await open();
    expect(await screen.findByText('Given earlier, no case yet')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(api.DELETE).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('button', { name: 'Use for this case' }));
    expect(await screen.findByText(/Filled in from/)).toBeInTheDocument();
  });

  it('says that the FIR ran out, not that the FIR number exists', async () => {
    api.POST.mockImplementation(async (path: string) => path === '/api/cases'
      ? { error: { message: 'This FIR is not waiting for a case any more, so the case was not registered. Give the FIR again.' }, response: { status: 409 } }
      : { data: { data: intake }, response: { status: 201 } });
    await open();
    give();
    await screen.findByText(/Filled in from/);
    type('Offence type', 'Theft');
    for (const box of within(screen.getByRole('group', { name: /Read each value back/ })).getAllByRole('checkbox')) fireEvent.click(box);
    submit();
    expect(await screen.findByRole('alert')).toHaveTextContent('Give the FIR again');
  });

  it('is not offered to a role that cannot register cases', async () => {
    answers['/api/me/permissions'] = [];
    render(<QueryClientProvider client={new QueryClient()}><NewCaseForm /></QueryClientProvider>);
    expect(await screen.findByText('Your role cannot register cases.')).toBeInTheDocument();
    expect(screen.queryByText('Start with the FIR')).not.toBeInTheDocument();
  });
});
