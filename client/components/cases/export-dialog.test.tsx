import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { apiClient } from '@/lib/api/client';
import { ExportDialog } from './export-dialog';

async function exportWith(result: unknown) {
  vi.spyOn(apiClient, 'POST').mockResolvedValue(result as never);
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { mutations: { retry: false } } })}>
      <ExportDialog caseId="case-1" />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: /Export case/ }));
  fireEvent.click(await screen.findByRole('button', { name: 'Export' }));
}

describe('ExportDialog', () => {
  it('gives the download and says whether the ledger holds the fingerprint', async () => {
    await exportWith({ data: { data: { id: 'exp-1', status: 'COMPLETED', ledgerAnchorId: null } } });
    const link = await screen.findByRole('link', { name: 'Download package' });
    expect(link).toHaveAttribute('href', '/api/cases/case-1/export/exp-1/download');
    expect(screen.getByText(/not recorded there/)).toBeInTheDocument();
  });

  it('shows the reason the server gave and no download', async () => {
    await exportWith({ error: { message: 'Export stopped: fir.pdf could not be read from storage.' } });
    expect(await screen.findByRole('alert')).toHaveTextContent('fir.pdf could not be read');
    expect(screen.queryByRole('link')).toBeNull();
  });
});

describe('an export that a second officer has to approve', () => {
  const NONE = { approvedBy: null, approvedAt: null, closedBy: null, closeReason: null, problem: null, onLedger: false, mayApprove: false, mayRefuse: false, mayWithdraw: false, whyNoDownload: 'No package' };
  const waiting = { ...NONE, id: 'exp-1', state: 'AWAITING_APPROVAL', needsApproval: true, files: 2, requestedBy: 'Officer One', requestedAt: '2026-12-01T04:00:00Z', reason: 'For the court' };
  const PREVIEW = {
    needsApproval: true, hiddenNames: 2, comparisons: { count: 1, leftOut: 0, failedChecks: 2 },
    files: [
      { id: 'a', name: 'note.txt', path: 'evidence/note.txt', leftOut: null, pagesLeftOut: [{ page: 2, reason: 'A scan' }], notCarriedOver: ['Hidden text'], start: '[protected person] was asked.' },
      { id: 'b', name: 'photo.jpg', path: null, leftOut: 'A picture cannot be redacted with certainty.', pagesLeftOut: [], notCarriedOver: [], start: null },
    ],
  };
  const answers: Record<string, unknown> = { '/api/cases/{id}/export': { id: 'exp-1', status: 'AWAITING_APPROVAL' }, '/api/cases/{id}/export/preview': PREVIEW };

  /** What GET answers beside the list of exports. */
  let others: Record<string, unknown> = {};
  beforeEach(() => void (others = {}));

  function open(item: object) {
    vi.spyOn(apiClient, 'GET').mockImplementation((async (path: string) => ({ data: { data: path === '/api/cases/{id}/exports' ? [item] : others[path] ?? [] } })) as never);
    const POST = vi.spyOn(apiClient, 'POST').mockImplementation((async (path: string) => ({ data: { data: answers[path] ?? { id: 'exp-1' } } })) as never);
    render(<QueryClientProvider client={new QueryClient()}><ExportDialog caseId="case-1" /></QueryClientProvider>);
    fireEvent.click(screen.getByRole('button', { name: /Export case/ }));
    return POST;
  }

  it('says that it waits and gives no download', async () => {
    const POST = open({ ...waiting, mayWithdraw: true });
    fireEvent.change(await screen.findByLabelText('Reason'), { target: { value: ' For the court ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Export' }));
    expect(await screen.findByText(/A second officer has to approve it here/)).toBeInTheDocument();
    expect(POST).toHaveBeenCalledWith('/api/cases/{id}/export', expect.objectContaining({ body: { reason: 'For the court' } }));
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
  });

  it('shows what goes in and what stays out with the reason', async () => {
    open(waiting);
    fireEvent.click(await screen.findByRole('button', { name: 'Show what goes in' }));
    expect(await screen.findByText(/1 redacted copy goes in, 1 file stays out/)).toHaveTextContent('2 failed checks');
    expect(screen.getByRole('list', { name: 'Goes in' })).toHaveTextContent('Left out: page 2 (A scan)');
    expect(screen.getByRole('list', { name: 'Stays out' })).toHaveTextContent('photo.jpg: A picture cannot be redacted with certainty.');
  });

  it('is approved only after a look at its contents, or refused with a reason', async () => {
    const POST = open({ ...waiting, mayApprove: true, mayRefuse: true });
    const item = within(await screen.findByRole('listitem', { name: /by Officer One/ }));
    expect(item.queryByRole('button', { name: 'Approve' })).toBeNull();
    fireEvent.click(item.getByRole('button', { name: 'Look at what it holds' }));
    fireEvent.click(await item.findByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(POST).toHaveBeenCalledWith('/api/cases/{id}/export/{exportId}/approve', expect.anything()));
    expect(POST).toHaveBeenCalledWith('/api/cases/{id}/export/preview', expect.objectContaining({ body: { exportId: 'exp-1' } }));
    expect(screen.getByText('2 names are hidden')).toBeInTheDocument();

    fireEvent.click(item.getByRole('button', { name: 'Refuse' }));
    const send = item.getByRole('button', { name: 'Refuse this export' });
    expect(send).toBeDisabled();
    fireEvent.change(item.getByLabelText(/Why it is refused/), { target: { value: 'Too many files' } });
    fireEvent.click(send);
    await waitFor(() => expect(POST).toHaveBeenCalledWith('/api/cases/{id}/export/{exportId}/refuse', expect.objectContaining({ body: { reason: 'Too many files' } })));
  });

  it('says who can approve it, and that it waits when nobody can', async () => {
    others = { '/api/cases/{caseId}/approvers': [{ name: 'A. Rao', role: 'STATION_HEAD' }, { name: 'B. Sen', role: 'SUPERVISOR' }] };
    open({ ...waiting, mayWithdraw: true });
    expect(await screen.findByText('Can be approved by A. Rao, Station head (SHO); B. Sen, Supervisor.')).toBeInTheDocument();
    cleanup();
    others = {};
    open({ ...waiting, mayWithdraw: true });
    expect(await screen.findByText(/It waits until one is appointed/)).toBeInTheDocument();
  });

  it('is released to one prosecutor, until a time and with a reason, and withdrawn', async () => {
    const release = { id: 'r-1', exportId: 'exp-1', releasedTo: 'P. Nair', releasedBy: 'A. Rao', releasedAt: '2026-12-22T06:00:00Z', until: '2026-12-30T06:00:00Z', reason: 'For the charge sheet', sha256: 'ab', withdrawnBy: null, withdrawnReason: null, open: true };
    others = {
      '/api/me/permissions': [{ resource: 'packageRelease', action: 'write' }],
      '/api/cases/{id}/releases': { prosecutors: [{ id: 'p1', name: 'P. Nair' }], releases: [release, { ...release, id: 'r-2', exportId: 'another', releasedTo: 'Somebody else' }] },
    };
    const POST = open({ ...waiting, state: 'COMPLETED', approvedBy: 'Officer Two', whyNoDownload: null });
    expect(await screen.findByRole('list', { name: 'Releases to prosecutors' })).toHaveTextContent('Released to P. Nair by A. Rao, open until 30 Dec 2026, 11:30 IST');
    expect(screen.queryByText(/Somebody else/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Release to a prosecutor' }));
    const send = screen.getByRole('button', { name: 'Release this package' });
    fireEvent.change(screen.getByLabelText(/Why it is released/), { target: { value: 'Asked for by the court' } });
    expect(send).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Public prosecutor'), { target: { value: 'p1' } });
    fireEvent.change(screen.getByLabelText(/Open until/), { target: { value: '2026-12-31T18:00' } });
    fireEvent.click(send);
    await waitFor(() => expect(POST).toHaveBeenCalledWith('/api/cases/{id}/export/{exportId}/releases', expect.objectContaining({
      params: { path: { id: 'case-1', exportId: 'exp-1' } }, body: { prosecutorId: 'p1', until: '2026-12-31T12:30:00.000Z', reason: 'Asked for by the court' },
    })));
    fireEvent.click(await screen.findByRole('button', { name: 'Withdraw the release to P. Nair' }));
    fireEvent.change(screen.getByLabelText(/Why the release is withdrawn/), { target: { value: 'Sent to the wrong person' } });
    fireEvent.click(screen.getByRole('button', { name: 'Withdraw this release' }));
    await waitFor(() => expect(POST).toHaveBeenCalledWith('/api/cases/{id}/releases/{releaseId}/withdraw', expect.objectContaining({ body: { reason: 'Sent to the wrong person' } })));
  });

  it('says why a finished package cannot be downloaded any more', async () => {
    open({ ...waiting, state: 'COMPLETED', approvedBy: 'Officer Two', whyNoDownload: 'Who is protected in this case has changed since this package was made.' });
    expect(await screen.findByText(/Who is protected in this case has changed/)).toBeInTheDocument();
    expect(screen.queryByRole('link')).toBeNull();
  });
});
