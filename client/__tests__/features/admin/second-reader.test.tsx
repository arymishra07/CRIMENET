import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import SecondReaderPage from '@/app/(protected)/admin/second-reader/page';

const { GET, POST } = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ apiClient: { GET, POST } }));

const ok = (data: unknown) => ({ data: { success: true, data }, response: { status: 200 } });
const status = {
  provider: 'Anthropic', model: 'claude-opus-5-6', keySet: false, sendsPictures: false, highestClass: 'NONE',
  parts: [{ part: 'fir-fields', refusal: 'The second reader is switched off for this.' }, { part: 'bill-fields', refusal: null }],
  month: { from: '2026-11-30T18:30:00.000Z', spent: '0.0132', limit: '5.0000', calls: 2, errors: 1, dropped: 3 }, approval: null,
};
const approval = {
  id: 'a', provider: 'Anthropic', region: 'us', approvedBy: 'Invented Commissioner', reference: 'TEST/7', approvedOn: '2026-12-01', recordedAt: '2026-12-02T06:00:00Z', recordedBy: 'First Officer',
};
let current: object;

beforeEach(() => {
  current = status;
  POST.mockReset().mockImplementation(async (path: string) => ok({ ...status, approval: path.endsWith('withdraw') ? null : approval }));
  GET.mockReset().mockImplementation(async () => ok(current));
});
afterEach(cleanup);
const show = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><SecondReaderPage /></QueryClientProvider>);

describe('the page of the second reader', () => {
  it('shows what is on, what was spent, and that nothing is sent without an approval', async () => {
    show();
    expect(await screen.findByText('None is on record, so nothing is sent.')).toBeInTheDocument();
    for (const text of ['Anthropic, claude-opus-5-6', 'Not set', '0.0132 US dollars of 5.0000', '2 times, 1 without an answer', 'The second reader is switched off for this.', 'Switched on']) {
      expect(screen.getByText(text)).toBeInTheDocument();
    }
    expect(screen.getByText(/A name that is not recognised is sent/)).toBeInTheDocument();
    expect(screen.getByText(/It cannot be kept in India/)).toBeInTheDocument();
  });

  it('says when the owner has set no limit', async () => {
    current = { ...status, month: { ...status.month, limit: null } };
    show();
    expect(await screen.findByText('0.0132 US dollars, no limit set')).toBeInTheDocument();
  });

  it('records an approval only when every part of it is given', async () => {
    show();
    const button = await screen.findByRole('button', { name: 'Record it' });
    fireEvent.change(screen.getByLabelText('Name and rank of who approved it'), { target: { value: 'Invented Commissioner' } });
    fireEvent.change(screen.getByLabelText('Number of the letter or order'), { target: { value: 'TEST/7' } });
    fireEvent.change(screen.getByLabelText('Date of the letter or order'), { target: { value: '2026-12-01' } });
    expect(button).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Where Anthropic may process it'), { target: { value: 'us' } });
    fireEvent.click(button);
    await waitFor(() => expect(POST.mock.calls[0]![1].body).toEqual({ approvedBy: 'Invented Commissioner', reference: 'TEST/7', approvedOn: '2026-12-01', region: 'us' }));
    expect(await screen.findByText('Anthropic, United States only')).toBeInTheDocument();
  });

  it('withdraws the approval', async () => {
    current = { ...status, approval };
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Withdraw the approval' }));
    expect(await screen.findByText('None is on record, so nothing is sent.')).toBeInTheDocument();
  });

  it('keeps a refusal on the screen', async () => {
    current = { ...status, approval };
    POST.mockResolvedValue({ error: { message: 'There is no approval on record to withdraw.' }, response: { status: 409 } });
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Withdraw the approval' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('There is no approval on record to withdraw.');
  });
});
