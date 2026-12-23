import React from 'react';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FileSheet } from '@/features/evidence/components/detail/file-sheet';

const { GET, POST } = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ apiClient: { GET, POST } }));

const ok = (data: unknown) => ({ data: { success: true, data }, response: { status: 200 } });
let total: number | null = 4;

beforeEach(() => {
  total = 4;
  GET.mockReset();
  URL.createObjectURL = vi.fn(() => 'blob:page');
  URL.revokeObjectURL = vi.fn();
  Element.prototype.scrollIntoView = vi.fn();
  GET.mockImplementation(async (path: string, options?: { params: { path: { page: string } } }) => {
    if (path === '/api/me/permissions') return ok([]);
    if (path === '/api/evidence/{id}') {
      return ok({
        evidence: { id: 'ev1', originalFileName: 'invoice.pdf', detectedMimeType: 'application/pdf', sha256Hash: '', sizeBytes: '9' },
        entities: [
          { id: 'e1', label: 'date', text: '01/12/2026', locator: { page: 4 } },
          { id: 'e2', label: 'person', text: 'Asha Rao', locator: null },
        ],
      });
    }
    if (path === '/api/evidence/{id}/timeline') return ok({ timeline: [] });
    if (path === '/api/evidence/{id}/viewer-session') return ok({ tokenId: 'tok', totalPages: total });
    const page = Number(options!.params.path.page);
    if (page > 4) return { error: { message: `This file has 4 pages. There is no page ${page}.` }, response: { status: 404 } };
    return { data: new Blob(['png']), response: { status: 200 } };
  });
});
afterEach(cleanup);

const tiles = () => GET.mock.calls.filter(([path]) => path === '/api/evidence/{id}/tile/{page}').map(([, o]) => o.params.path.page);

async function open(page?: number | null) {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <FileSheet file={{ id: 'ev1', title: 'invoice.pdf', uploadedAt: '2026-12-16T04:00:00Z' }} page={page} onClose={() => {}} />
    </QueryClientProvider>,
  );
  await screen.findByText('Asha Rao');
}
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

describe('opening the source of a finding', () => {
  it('goes to the exact page and does not page past the end', async () => {
    await open(4);
    press('View page 4');
    expect(await screen.findByText('Page 4 of 4')).toBeInTheDocument();
    expect(tiles()).toEqual(['4']);
    expect(screen.getByRole('button', { name: 'Next page' })).toBeDisabled();
  });

  it('says that no page is recorded, and shows none until asked', async () => {
    await open(null);
    expect(screen.getByText(/No exact page is recorded/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'View file' })).not.toBeInTheDocument();
    expect(tiles()).toEqual([]);
    press('View from the first page');
    await waitFor(() => expect(tiles()).toEqual(['1']));
  });

  it('gives the reason when the page is not in the file', async () => {
    await open(9);
    press('View page 9');
    expect(await screen.findByRole('alert')).toHaveTextContent('There is no page 9.');
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
  });

  it('makes up no total for an old file', async () => {
    total = null;
    await open();
    press('View file');
    expect(await screen.findByText('Page 1 (number of pages not known)')).toBeInTheDocument();
    for (let page = 2; page <= 4; page++) {
      press('Next page');
      await screen.findByText(`Page ${page} (number of pages not known)`);
    }
    press('Next page');
    expect(await screen.findByRole('alert')).toHaveTextContent('There is no page 5.');
    expect(screen.getByRole('img', { name: 'Page 4 of invoice.pdf' })).toBeInTheDocument();
  });

  it('opens the page a value was read from', async () => {
    await open();
    expect(screen.getAllByRole('button', { name: /^Open page/ })).toHaveLength(1);
    press('Open page 4');
    expect(await screen.findByText('Page 4 of 4')).toBeInTheDocument();
    expect(tiles()).toEqual(['4']);
  });
});
