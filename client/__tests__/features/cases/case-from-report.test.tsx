import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NewCaseForm } from '@/features/cases/components/new-case/new-case-form';

const api = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ apiClient: api, typedApiClient: api }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/features/auth/lib/auth-client', () => ({
  useSession: () => ({ data: { user: { role: 'INSPECTOR', policeStationId: 'station-1' } }, isPending: false }),
}));

const same = (name: string, value: string, more = {}) => ({ name, status: 'same', value, file: value, picture: value, page: 1, ...more });
const report = {
  fields: [
    { name: 'firNumber', status: 'different', value: null, file: '0043', picture: '0042', page: 1 },
    same('year', '2025'),
    same('policeStation', 'नमूनापुर'),
    same('registeredAt', '05/02/2025 18:30', { localTime: '2025-02-05T18:30' }),
    same('receivedAt', '05/02/2025 18:10', { localTime: '2025-02-05T18:10' }),
    same('occurredFrom', 'XX/02/2025 21:00', { uncertain: true }),
  ],
  missing: ['district', 'actsAndSections'],
  narrative: 'मेरा बैग चोरी हो गया।',
};
let fir: unknown;

beforeEach(() => {
  fir = report;
  api.POST.mockReset().mockResolvedValue({ data: { data: { id: 'case-9' } }, response: { status: 201 } });
  api.GET.mockReset().mockImplementation(async (path: string) => {
    const data: Record<string, unknown> = {
      '/api/me/permissions': [{ resource: 'case', action: 'create' }],
      '/api/police-stations': { data: [{ id: 'station-1', name: 'Test Station' }], totalPages: 1 },
      '/api/offences': [{ id: 'sec-1', act: 'BNS', code: '303', title: 'Theft' }],
      '/api/evidence/{id}': { evidence: { id: 'ev1', originalFileName: 'fir.pdf' }, entities: [], textCheck: { fir } },
    };
    return { data: { data: data[path] }, response: { status: 200 } };
  });
});
afterEach(cleanup);

async function open() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <NewCaseForm fromFile="ev1" />
    </QueryClientProvider>,
  );
  await screen.findByDisplayValue('Test Station');
}
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const submit = () => fireEvent.click(screen.getByRole('button', { name: 'Register case' }));
const readBack = () => within(screen.getByRole('group', { name: /Read each value back/ }));
const boxes = () => readBack().getAllByRole('checkbox') as HTMLInputElement[];
async function fillRest() {
  await open();
  type('FIR number', '0042');
  type('Occurred at (IST)', '2025-02-04T21:00');
  type('Offence type', 'Theft');
}

describe('a new case from a report on file', () => {
  it('fills in only what is certain and says what is missing or in dispute', async () => {
    await open();
    expect(screen.getByLabelText('FIR number')).toHaveValue('');
    expect(screen.getByLabelText('FIR year')).toHaveValue(2025);
    expect(screen.getByLabelText('Registered at (IST)')).toHaveValue('2025-02-05T18:30');
    expect(screen.getByLabelText('Occurred at (IST)')).toHaveValue('');
    expect(screen.getByLabelText('Offence type')).toHaveValue('');
    expect(screen.getByLabelText('Narrative')).toHaveValue('मेरा बैग चोरी हो गया।');
    expect(screen.getByText('Not found in the report: District, Acts and sections.')).toBeInTheDocument();
    expect(readBack().getByText(/The file's text says "0043", but the page shows "0042"/)).toBeInTheDocument();
    expect(readBack().getByText(/XX\/02\/2025 21:00, page 1. The report itself is not certain/)).toBeInTheDocument();
    expect(readBack().getByText(/Information received at the station: 05\/02\/2025 18:10/)).toBeInTheDocument();
    expect(readBack().getByText('Acts and sections: not found in the report.')).toBeInTheDocument();
    expect(readBack().getByText('none chosen')).toBeInTheDocument();
  });

  it('registers nothing until each value has been read back', async () => {
    await fillRest();
    boxes().slice(1).forEach((box) => fireEvent.click(box));
    submit();
    expect(screen.getByText('Read each value back against the report and tick it.')).toBeInTheDocument();
    expect(api.POST).not.toHaveBeenCalled();
    fireEvent.click(boxes()[0]!);
    submit();
    await waitFor(() => expect(api.POST).toHaveBeenCalled());
    expect(api.POST.mock.calls[0]![1].body).toMatchObject({
      firNumber: '0042', firYear: 2025, offenceSectionIds: [],
      readBack: { evidenceFileId: 'ev1', confirmed: expect.arrayContaining(['firNumber', 'registeredAt', 'offenceSectionIds', 'narrative']) },
    });
  });

  it('takes a tick away when the value is changed afterwards', async () => {
    await fillRest();
    boxes().forEach((box) => fireEvent.click(box));
    expect(boxes().every((box) => box.checked)).toBe(true);
    type('FIR number', '0043');
    expect(boxes().map((box) => box.checked)).toEqual([false, true, true, true, true, true, true]);
    submit();
    expect(api.POST).not.toHaveBeenCalled();
  });

  it('sends to the empty form when the file is no police report', async () => {
    fir = null;
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <NewCaseForm fromFile="ev1" />
      </QueryClientProvider>,
    );
    expect(await screen.findByRole('link', { name: 'Fill in the form yourself' })).toHaveAttribute('href', '/cases/new');
  });
});
