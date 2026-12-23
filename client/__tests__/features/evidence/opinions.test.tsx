import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Opinions, StartChecks } from '@/features/evidence/components/detail/opinions';

const api = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }));
const may = vi.hoisted(() => ({ rights: [] as string[] }));
vi.mock('@/lib/api/client', () => ({ apiClient: api }));
vi.mock('@/lib/hooks/use-can', () => ({ useCan: (resource: string, action: string) => may.rights.includes(`${resource}:${action}`) }));

const show = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><Opinions fileId="f1" /><StartChecks fileId="f1" /></QueryClientProvider>);

beforeEach(() => {
  api.GET.mockReset().mockResolvedValue({ data: { data: [{ id: 'o1', opinion: 'The seal is printed', author: 'Dr. Iyer', writtenAt: '2026-12-23T06:00:00Z' }] } });
  api.POST.mockReset().mockResolvedValue({ data: { message: 'Done by the server.' }, response: { status: 200 } });
});

describe('opinions and checks of a file', () => {
  it('lets a forensic expert write one and start no check', async () => {
    may.rights = ['expertOpinion:write'];
    show();
    expect(await screen.findByText('The seal is printed')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Look for copies/ })).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Your opinion/), { target: { value: ' The seal is a stamp after all ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save opinion' }));
    await waitFor(() => expect(api.POST).toHaveBeenCalledWith('/api/evidence/{id}/opinions', expect.objectContaining({ body: { opinion: 'The seal is a stamp after all' } })));
  });

  it('lets an analyst start the checks and write nothing', async () => {
    may.rights = ['evidence:startCheck'];
    show();
    expect(await screen.findByText('Dr. Iyer, 23 Dec 2026, 11:30 IST')).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Look for copies/ }));
    expect(await screen.findByText('Done by the server.')).toBeInTheDocument();
    expect(api.POST).toHaveBeenCalledWith('/api/evidence/{id}/checks', expect.anything());
  });
});
