import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EvidenceTab } from '@/features/cases/components/tabs/evidence-tab';
import { apiClient } from '@/lib/api/client';

const { may } = vi.hoisted(() => ({ may: { refused: [] as string[] } }));
vi.mock('@/lib/api/client', () => ({ apiClient: { GET: vi.fn(), POST: vi.fn() } }));
vi.mock('@/lib/hooks/use-can', () => ({ useCan: (resource: string, action: string) => !may.refused.includes(`${resource}:${action}`) }));

const get = vi.mocked(apiClient.GET) as unknown as ReturnType<typeof vi.fn>;
const post = vi.mocked(apiClient.POST) as unknown as ReturnType<typeof vi.fn>;

const row = {
  id: 'ev1',
  originalFileName: 'seizure-memo.pdf',
  detectedMimeType: 'application/pdf',
  processingStatus: 'COMPLETED',
  uploadedAt: '2026-12-16T04:00:00Z',
};

function renderTab() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <EvidenceTab caseId="case-1" />
    </QueryClientProvider>,
  );
}

function choose(file: File) {
  fireEvent.click(screen.getByRole('button', { name: /Upload evidence/i }));
  fireEvent.change(screen.getByLabelText('Evidence files'), { target: { files: [file] } });
  if (!file.name.endsWith('.pdf')) return;
  fireEvent.click(screen.getByRole('radio', { name: 'No' }));
  fireEvent.click(screen.getByRole('button', { name: 'Send this file' }));
}

describe('EvidenceTab', () => {
  beforeEach(() => {
    get.mockReset();
    post.mockReset();
    may.refused = [];
    get.mockResolvedValue({ data: { data: { items: [row] } } });
  });

  it('lists the files the server returns', async () => {
    renderTab();
    expect(await screen.findByText('seizure-memo.pdf')).toBeInTheDocument();
  });

  it('says when files of the case are not in the list, and lists them on request', async () => {
    get.mockImplementation(async (path: string, options?: { params?: { query?: { limit?: number } } }) => {
      if (path !== '/api/evidence/cases/{caseId}') return { data: { data: {} } };
      const items = [row, { ...row, id: 'ev0', originalFileName: 'oldest.pdf' }];
      return { data: { data: { items: options?.params?.query?.limit ? items : [row], total: 2 } } };
    });
    renderTab();
    expect(await screen.findByText(/Only the newest 1 of 2 files are listed/)).toBeInTheDocument();
    expect(screen.queryByText('oldest.pdf')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'List them all' }));
    expect(await screen.findByText('oldest.pdf')).toBeInTheDocument();
    expect(screen.queryByText(/Only the newest/)).not.toBeInTheDocument();
  });

  it('does not show an empty vault when the list cannot be read', async () => {
    get.mockResolvedValue({ error: { message: 'down' } });
    renderTab();
    expect(await screen.findByRole('alert')).toHaveTextContent('could not be loaded');
    expect(screen.queryByText('This case has no evidence yet.')).not.toBeInTheDocument();
  });

  it('sends the chosen file to the case and reports the server answer', async () => {
    post.mockResolvedValue({ data: { data: { results: [{ fileName: 'a.csv', evidenceFileId: 'ev2', status: 'QUEUED' }] } } });
    renderTab();
    choose(new File(['a,b'], 'a.csv', { type: 'text/csv' }));
    expect(await screen.findByText('Received. Status: queued')).toBeInTheDocument();
    const [path, options] = post.mock.calls[0]!;
    expect(path).toBe('/api/evidence/cases/{caseId}');
    expect((options as { params: { path: { caseId: string } } }).params.path.caseId).toBe('case-1');
    await waitFor(() => expect(get.mock.calls.length).toBeGreaterThan(1));
  });

  it('offers no upload to an analyst, and to a forensic expert the file alone', async () => {
    may.refused = ['evidence:add', 'evidence:upload'];
    const { unmount } = renderTab();
    expect(await screen.findByText('seizure-memo.pdf')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Upload evidence/i })).not.toBeInTheDocument();
    unmount();

    may.refused = ['evidence:upload'];
    post.mockResolvedValue({ data: { data: { results: [{ fileName: 'a.csv', evidenceFileId: 'ev2', status: 'QUEUED' }] } } });
    renderTab();
    choose(new File(['a,b'], 'a.csv', { type: 'text/csv' }));
    expect(await screen.findByText('Received. Status: queued')).toBeInTheDocument();
    expect(screen.queryByLabelText('Type of record')).not.toBeInTheDocument();
    expect(screen.queryByText('How were these files collected?')).not.toBeInTheDocument();
    const { params, bodySerializer } = post.mock.calls[0]![1] as { params: { query: object }; bodySerializer: () => FormData };
    expect(params.query).toEqual({});
    expect([...bodySerializer().keys()]).toEqual(['file']);
  });

  it('shows why a file was refused', async () => {
    post.mockResolvedValue({ error: { message: 'Upload failed: Duplicate file' } });
    renderTab();
    choose(new File(['x'], 'b.pdf', { type: 'application/pdf' }));
    expect(await screen.findByText('Upload failed: Duplicate file')).toBeInTheDocument();
    expect(screen.queryByText(/Received/)).not.toBeInTheDocument();
  });

  const answer = (id: string, status: string, sourceType: string | null = null) => ({
    data: { data: { results: [{ fileName: 'x', evidenceFileId: id, status, sourceType }] } },
  });
  const pdf = () => new File(['x'], 'memo.pdf', { type: 'application/pdf' });

  it('warns that a quarantined file was not accepted for processing', async () => {
    post.mockResolvedValue(answer('ev9', 'QUARANTINED'));
    renderTab();
    await screen.findByText('seizure-memo.pdf');
    choose(pdf());
    expect(await screen.findByText(/Quarantined: the virus scanner flagged this file/)).toBeInTheDocument();
    expect(screen.queryByText(/Received/)).not.toBeInTheDocument();
  });

  it('says that a file nobody has scanned is kept but locked', async () => {
    post.mockResolvedValue({ data: { data: { results: [{ fileName: 'x', evidenceFileId: 'ev9', status: 'UPLOADED', locked: true }] } } });
    renderTab();
    await screen.findByText('seizure-memo.pdf');
    choose(pdf());
    expect(await screen.findByText(/Kept, but locked: no virus scan has cleared this file yet/)).toBeInTheDocument();
    expect(screen.queryByText(/Received/)).not.toBeInTheDocument();
  });

  it('says a repeated file was already on the case', async () => {
    post.mockResolvedValue(answer('ev1', 'COMPLETED'));
    renderTab();
    await screen.findByText('seizure-memo.pdf');
    choose(pdf());
    expect(await screen.findByText(/Already on this case. No second copy was added./)).toBeInTheDocument();
    expect(screen.queryByText(/Received/)).not.toBeInTheDocument();
  });

  it('shows the type the server read and records the one the officer confirms', async () => {
    const fresh = { ...row, id: 'ev5', originalFileName: 'memo.pdf', suggestedSourceType: 'FIR' };
    let sent = false;
    get.mockImplementation(async () => ({ data: { data: { items: sent ? [fresh, row] : [row] } } }));
    post.mockImplementationOnce(async () => {
      sent = true;
      return answer('ev5', 'UPLOADED');
    });
    post.mockResolvedValueOnce(answer('ev5', 'UPLOADED', 'SURVEILLANCE'));
    renderTab();
    await screen.findByText('seizure-memo.pdf');
    choose(pdf());
    expect(await screen.findByText(/Looks like fir, from what is in the file/i)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Type of memo.pdf'), { target: { value: 'SURVEILLANCE' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm type' }));
    expect(await screen.findByText('Recorded as surveillance report.')).toBeInTheDocument();
    const [, options] = post.mock.calls[1]!;
    expect((options as { params: { query: { sourceType: string } } }).params.query.sourceType).toBe('SURVEILLANCE');
  });
});
