import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HandInFiles } from '@/features/uploads/components/hand-in-files';

const api = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn(), PUT: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ apiClient: api }));

const ok = (data: unknown) => ({ data: { data }, response: { status: 200 } });
const receipt = { fileName: 'memo.pdf', caseNumber: '12/2026', receivedAt: '2026-12-23T06:00:00Z', sizeBytes: 2048, sha256: 'ab'.repeat(32), scanState: 'CLEAN' };
let cases: object[];
let receipts: object[];
/** Large recordings of this account, as the server lists them. */
let recordings: Array<Record<string, unknown>>;

const show = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><HandInFiles /></QueryClientProvider>);
const pick = (...names: string[]) => fireEvent.change(screen.getByLabelText('Files'), { target: { files: names.map((name) => new File(['x'.repeat(name.startsWith('long') ? 50 : 1)], name)) } });
const answer = (name: string, words: string) => fireEvent.click(within(screen.getByRole('group', { name: `Is this an FIR? ${name}` })).getByRole('radio', { name: words }));
const send = () => fireEvent.click(screen.getByRole('button', { name: /^Send/ }));
const names = () => api.POST.mock.calls.map(([, options]) => [...(options.bodySerializer?.().entries() ?? [])].map(([field, value]) => [field, value instanceof File ? value.name : value]));

beforeEach(() => {
  cases = [{ id: 'case-1', caseNumber: '12/2026' }, { id: 'case-2', caseNumber: '13/2026' }];
  receipts = [];
  recordings = [];
  api.GET.mockReset().mockImplementation(async (path: string) => ok(({
    '/api/uploads/cases': cases, '/api/uploads/receipts': receipts, '/api/me/permissions': [{ resource: 'evidence', action: 'add' }, { resource: 'uploadReceipt', action: 'read' }],
    '/api/evidence/cases/{caseId}/uploads': { onePieceBytes: 20, maxBytes: 1000, uploads: recordings },
  } as Record<string, unknown>)[path]));
  api.POST.mockReset();
});
afterEach(cleanup);

describe('handing files in', () => {
  it('takes no file before the case is chosen, sends the file alone, and shows the receipt', async () => {
    api.POST.mockImplementation(async () => (receipts = [receipt], ok({ results: [], receipts: [receipt] })));
    show();
    await screen.findByRole('option', { name: '13/2026' });
    expect(screen.getByLabelText('Files')).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Case number'), { target: { value: 'case-2' } });
    pick('photo.jpg');
    expect(await screen.findByText('One file was received.')).toBeInTheDocument();
    const [path, options] = api.POST.mock.calls[0]!;
    expect([path, options.params, [...options.bodySerializer().keys()]]).toEqual(['/api/evidence/cases/{caseId}', { path: { caseId: 'case-2' } }, ['file']]);
    expect(await screen.findByText('Case 12/2026, 23 Dec 2026, 11:30 IST, 2.0 KB')).toBeInTheDocument();
    expect(screen.getByText('Scanned, nothing found')).toBeInTheDocument();
    // A receipt opens nothing.
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  it('says of each file why it was not received, and goes on with the next', async () => {
    cases = [cases[0]!];
    api.POST.mockResolvedValueOnce({ error: { message: 'The file is larger than 500 MB' }, response: { status: 413 } }).mockResolvedValueOnce(ok({ results: [], receipts: [receipt] }));
    show();
    await screen.findByRole('option', { name: '12/2026' });
    pick('film.mp4', 'photo.jpg');
    expect(await screen.findByRole('alert')).toHaveTextContent('film.mp4: The file is larger than 500 MB');
    expect(await screen.findByText('One file was received.')).toBeInTheDocument();
  });

  it('never calls a file received without a receipt', async () => {
    cases = [cases[0]!];
    api.POST.mockResolvedValue(ok({ results: [], receipts: [] }));
    show();
    await screen.findByRole('option', { name: '12/2026' });
    pick('photo.jpg');
    expect(await screen.findByRole('alert')).toHaveTextContent('The server gave no receipt');
    await waitFor(() => expect(screen.queryByText(/received\./)).not.toBeInTheDocument());
  });

  it('asks of a paper whether it is an FIR, and sends it only with the answer', async () => {
    cases = [cases[0]!];
    api.POST.mockResolvedValue(ok({ results: [], receipts: [receipt] }));
    show();
    await screen.findByRole('option', { name: '12/2026' });
    pick('memo.pdf', 'photo.jpg', 'complaint.docx');
    expect(await screen.findByText('One file was received.')).toBeInTheDocument();
    expect(names()).toEqual([[['file', 'photo.jpg']]]);
    answer('memo.pdf', 'No');
    expect(screen.getByRole('button', { name: /^Send/ })).toBeDisabled();
    answer('complaint.docx', 'Yes, the FIR of this case');
    send();
    expect(await screen.findByText('3 files were received.')).toBeInTheDocument();
    expect(names().slice(1)).toEqual([[['firAnswer', 'NOT_FIR'], ['file', 'memo.pdf']], [['firAnswer', 'THIS_CASE'], ['file', 'complaint.docx']]]);
    expect(screen.queryByText(/Is this an FIR\?/)).not.toBeInTheDocument();
  });

  it('sends a large recording in parts, and does not call it received before its receipt is there', async () => {
    cases = [cases[0]!];
    const upload = { id: 'up-1', fileName: 'long.mp4', sizeBytes: 50, partBytes: 50, partCount: 1, arrivedParts: 0, state: 'RECEIVING', problem: null, startedAt: '2026-12-23T06:00:00Z', endsAt: '2026-12-26T06:00:00Z', sentAt: null, evidence: null };
    api.POST.mockImplementation(async (path: string) => {
      if (path === '/api/evidence/cases/{caseId}/uploads') return (recordings = [upload], ok(upload));
      return (recordings = [{ ...upload, state: 'CHECKING' }], ok(recordings[0]));
    });
    api.PUT.mockResolvedValue(ok({ number: 1, again: false }));
    const list = api.GET.getMockImplementation()!;
    api.GET.mockImplementation(async (path: string) => (path === '/api/evidence/uploads/{uploadId}' ? ok({ ...upload, arrived: [] }) : list(path)));
    show();
    await screen.findByRole('option', { name: '12/2026' });
    pick('long.mp4');
    expect(await screen.findByText(/All of it has arrived and is being checked/)).toBeInTheDocument();
    expect(api.POST.mock.calls[0]![1].body).toEqual({ fileName: 'long.mp4', mimeType: '', sizeBytes: 50 });
    expect(screen.queryByText(/received\./)).not.toBeInTheDocument();
  });

  it('says of a recording that was taken only that it was handed in, and lists its receipt', async () => {
    cases = [cases[0]!];
    receipts = [{ ...receipt, fileName: 'long.mp4', scanState: 'TOO_LARGE_FOR_SCANNER' }];
    recordings = [{ id: 'up-1', fileName: 'long.mp4', sizeBytes: 50, partBytes: 50, partCount: 1, arrivedParts: 1, state: 'RECORDED', problem: null, startedAt: '2026-12-23T06:00:00Z', endsAt: '2026-12-26T06:00:00Z', sentAt: '2026-12-23T06:01:00Z', evidence: null }];
    show();
    expect(await screen.findByText('Checked and handed in. The receipt is in your list.')).toBeInTheDocument();
    expect(await screen.findByText(/It is too large for the virus scan/)).toBeInTheDocument();
    expect(screen.queryByText(/on this case|added to the case/)).not.toBeInTheDocument();
  });

  it('says so without a case', async () => {
    cases = [];
    show();
    expect(await screen.findByText(/You are assigned to no case/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Files')).not.toBeInTheDocument();
  });
});
