import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BeforeUpload } from '@/features/evidence/components/detail/before-upload';
import { CustodyPanel } from '@/features/evidence/components/integrity/custody-panel';
import { FirPanel } from '@/features/evidence/components/upload/fir-panel';

const api = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ apiClient: api, typedApiClient: api }));

const GAP = 'The file says 1 Dec 2026, 21:15. It was uploaded 20 days later.';
const times = {
  uploadedAt: '2026-12-21T15:45:00.000Z',
  file: { state: 'FOUND', times: [], error: null, readAt: '2026-12-21T15:46:00.000Z' },
  collections: [], explanations: [],
  mark: { state: 'NOT_EXPLAINED', open: [{ code: 'LONG_GAP', text: GAP }] },
  lines: [
    { origin: 'FILE', text: 'Taken at 1 Dec 2026, 21:15.' },
    { origin: 'OFFICER', text: 'Collected from the shop owner.' },
    { origin: 'SERVER', text: 'Uploaded at 21 Dec 2026, 21:15.' },
  ],
  note: 'This server cannot tell whether a file was changed before it was uploaded.',
};
const file = (id: string, more = {}) => ({ id, fileName: `${id}.pdf`, uploadedAt: '2026-12-21T04:00:00.000Z', uploadedBy: 'A', beforeCase: false, scanState: 'CLEAN', locked: false, question: null, note: null, ofOtherMatter: false, answers: [], ...more });
let answers: Record<string, unknown>;

beforeEach(() => {
  answers = {
    '/api/me/permissions': [{ resource: 'evidence', action: 'upload' }],
    '/api/evidence/{id}/times': times,
  };
  api.POST.mockReset();
  api.GET.mockReset().mockImplementation(async (path: string) =>
    answers[path] ? { data: { data: answers[path] }, response: { status: 200 } } : { error: { message: 'down' }, response: { status: 500 } });
});
afterEach(cleanup);

const show = (node: React.ReactNode) =>
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{node}</QueryClientProvider>);

describe('the time before an upload', () => {
  it('says who says what, that the gap is not explained, and no verdict', async () => {
    const { container } = show(<BeforeUpload fileId="ev1" />);
    expect(await screen.findByText('Gap not explained')).toBeInTheDocument();
    expect(screen.getByText(GAP)).toBeInTheDocument();
    for (const origin of ['The file', 'Officer', 'This server']) expect(screen.getByText(origin)).toBeInTheDocument();
    expect(screen.getByText(times.note)).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/tamper|genuine|authentic|suspicious/i);
  });

  it('takes an explanation and shows the answer of the server', async () => {
    api.POST.mockResolvedValue({ data: { data: { ...times, mark: { state: 'EXPLAINED', open: [] } } }, response: { status: 201 } });
    show(<BeforeUpload fileId="ev1" />);
    const save = await screen.findByRole('button', { name: 'Save explanation' });
    expect(save).toBeDisabled();
    fireEvent.change(screen.getByLabelText('What explains this?'), { target: { value: ' The shop was closed. ' } });
    fireEvent.click(save);
    expect(await screen.findByText('Explained by an officer.')).toBeInTheDocument();
    expect(api.POST).toHaveBeenCalledWith('/api/evidence/{id}/time-explanations', expect.objectContaining({ params: { path: { id: 'ev1' } }, body: { explanation: 'The shop was closed.' } }));
  });

  it('sends the time of collection as Indian time, and only what was filled in', async () => {
    api.POST.mockResolvedValue({ data: { data: times }, response: { status: 201 } });
    show(<BeforeUpload fileId="ev1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'State how it was collected' }));
    expect(screen.getByRole('button', { name: 'Save statement' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Collected at (IST)'), { target: { value: '2026-12-02T11:00' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save statement' }));
    await waitFor(() => expect(api.POST).toHaveBeenCalled());
    expect(api.POST.mock.calls[0]![1].body).toEqual({ collectedAt: '2026-12-02T11:00:00+05:30' });
  });

  it('offers nothing to write to somebody without the right', async () => {
    answers['/api/me/permissions'] = [{ resource: 'evidence', action: 'read' }];
    show(<BeforeUpload fileId="ev1" />);
    await screen.findByText('Gap not explained');
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('does not call a failed reading "no time"', async () => {
    answers['/api/evidence/{id}/times'] = { ...times, mark: { state: 'NOT_KNOWN', open: [] }, file: { ...times.file, state: 'ERROR' } };
    show(<BeforeUpload fileId="ev1" />);
    expect(await screen.findByText(/The times in the file are not known/)).toBeInTheDocument();
    expect(screen.queryByText(/nothing here needs/i)).not.toBeInTheDocument();
  });

  it('says so when it cannot be loaded', async () => {
    delete answers['/api/evidence/{id}/times'];
    show(<BeforeUpload fileId="ev1" />);
    expect(await screen.findByText(/could not be loaded/)).toBeInTheDocument();
  });

  it('stands first in the custody record, as no record of this server', async () => {
    const evidence = { id: 'ev1', uploadedAt: times.uploadedAt, sha256Hash: 'a'.repeat(64), scanState: 'CLEAN', isVerified: true } as never;
    show(<CustodyPanel evidence={evidence} />);
    const before = await screen.findByText('Before upload: gap not explained');
    const list = before.closest('li')!;
    expect(list).toHaveTextContent('This server did not have the file yet.');
    expect(list.parentElement!.firstElementChild).toBe(list);
  });
});

describe('the FIR of a case', () => {
  it('says plainly that there is none, and offers its own upload', async () => {
    answers['/api/cases/{caseId}/fir'] = { current: null, others: [], choices: [] };
    show(<FirPanel caseId="case-1" />);
    expect(await screen.findByText(/No FIR on file yet/)).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'Upload FIR' }));
    api.POST.mockResolvedValue({ data: { data: { results: [{ fileName: 'fir.pdf', evidenceFileId: 'ev2', status: 'QUEUED', sourceType: 'FIR' }] } } });
    fireEvent.change(screen.getByLabelText('Collected by'), { target: { value: 'SI Test' } });
    fireEvent.change(screen.getByLabelText('FIR file'), { target: { files: [new File(['x'], 'fir.pdf', { type: 'application/pdf' })] } });
    await waitFor(() => expect(api.POST).toHaveBeenCalled());
    const options = api.POST.mock.calls[0]![1];
    const sent = options.bodySerializer() as FormData;
    expect(options.params.query).toEqual({ sourceType: 'FIR' });
    expect(JSON.parse(sent.get('collection') as string)).toEqual({ collectedBy: 'SI Test' });
    expect([...sent.keys()].at(-1)).toBe('file');
  });

  it('names the current one, says there are two, and changes it only with a reason', async () => {
    answers['/api/cases/{caseId}/fir'] = { current: file('first', { beforeCase: true }), others: [file('second')], choices: [] };
    show(<FirPanel caseId="case-1" />);
    expect(await screen.findByText(/There are two FIR files/)).toBeInTheDocument();
    expect(screen.getByText('first.pdf').parentElement).toHaveTextContent('on record since 21 Dec 2026');
    expect(screen.getByText('first.pdf').parentElement).toHaveTextContent('before the case was registered');
    fireEvent.click(await screen.findByRole('button', { name: 'Make this the FIR of the case' }));
    const save = screen.getByRole('button', { name: 'Save' });
    expect(save).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/Why second.pdf/), { target: { value: 'Signed copy' } });
    api.POST.mockResolvedValue({ data: { data: { current: file('second'), others: [file('first')], choices: [] } }, response: { status: 201 } });
    fireEvent.click(save);
    await waitFor(() => expect(api.POST.mock.calls[0]![1].body).toEqual({ evidenceFileId: 'second', reason: 'Signed copy' }));
  });
});
