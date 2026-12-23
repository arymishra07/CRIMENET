import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OriginalDownload } from '@/features/evidence/components/detail/original-download';

const { GET, POST } = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ apiClient: { GET, POST } }));

const show = (action: string) => {
  GET.mockResolvedValue({ data: { data: [{ resource: 'evidence', action }] } });
  render(<QueryClientProvider client={new QueryClient()}><OriginalDownload fileId="f1" fileName="fir.pdf" /></QueryClientProvider>);
};
async function send(reason: string) {
  fireEvent.click(await screen.findByRole('button', { name: 'Download the original' }));
  fireEvent.change(screen.getByLabelText(/Why the original is needed/), { target: { value: reason } });
  return screen.getByRole('button', { name: 'Download' });
}

beforeEach(() => {
  POST.mockReset();
  URL.createObjectURL = vi.fn(() => 'blob:here');
  URL.revokeObjectURL = vi.fn();
});
afterEach(cleanup);

describe('the untouched file', () => {
  it('is not offered to a role that may not have it', async () => {
    show('download');
    expect(await screen.findByText('Your role may not download original files.')).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('needs a reason, and is saved under its own name', async () => {
    const saved: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { saved.push(this.download); });
    POST.mockResolvedValue({ data: new Blob(['%PDF']), response: { status: 200 } });
    show('downloadOriginal');
    const button = await send('short');
    expect(button).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/Why the original is needed/), { target: { value: 'For the laboratory' } });
    fireEvent.click(button);
    expect(await screen.findByText('The original was downloaded.')).toBeInTheDocument();
    expect(saved).toEqual(['fir.pdf']);
    expect(POST).toHaveBeenCalledWith('/api/evidence/{id}/original', expect.objectContaining({ body: { reason: 'For the laboratory' } }));
  });

  it('shows why the server refused', async () => {
    POST.mockResolvedValue({ error: { message: 'Enter a new code.' }, response: { status: 403 } });
    show('downloadOriginal');
    fireEvent.click(await send('For the laboratory'));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Enter a new code.'));
    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });
});
