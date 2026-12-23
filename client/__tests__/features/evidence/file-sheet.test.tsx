import React from 'react';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EvidenceTab } from '@/features/cases/components/tabs/evidence-tab';

const { GET, POST } = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ apiClient: { GET, POST } }));

const row = {
  id: 'ev1',
  originalFileName: 'fir.pdf',
  detectedMimeType: 'application/pdf',
  processingStatus: 'COMPLETED',
  uploadedAt: '2026-12-16T04:00:00Z',
};
const ok = (data: unknown) => ({ data: { success: true, data }, response: { status: 200 } });

beforeEach(() => {
  GET.mockReset();
  POST.mockReset();
  URL.createObjectURL = vi.fn(() => 'blob:page');
  URL.revokeObjectURL = vi.fn();
  GET.mockImplementation(async (path: string) => {
    if (path === '/api/me/permissions') return ok([{ resource: 'evidence', action: 'verify' }]);
    if (path === '/api/evidence/cases/{caseId}') return ok({ items: [row] });
    if (path === '/api/evidence/{id}') {
      return ok({
        evidence: { ...row, sha256Hash: 'abc123', sizeBytes: '900' },
        entities: [
          { id: 'e1', label: 'accused', text: 'Ramesh Kumar' },
          { id: 'e2', label: 'accused', text: 'Ramesh Kumar' },
          { id: 'e3', label: 'mobile', text: '9800000001' },
        ],
      });
    }
    if (path === '/api/evidence/{id}/timeline') {
      return ok({ timeline: [{ id: 's1', stage: 'EMBED_INDEX', status: 'SKIPPED', error: 'No provider is set.' }] });
    }
    if (path === '/api/evidence/{id}/viewer-session') return ok({ tokenId: 'tok1' });
    return { data: new Blob(['png']), response: { status: 200 } };
  });
});
afterEach(cleanup);

async function open() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <EvidenceTab caseId="case-1" />
    </QueryClientProvider>,
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Open fir.pdf' }));
  await screen.findByText('Ramesh Kumar');
}

describe('Evidence file panel', () => {
  it('shows what was read once each, and why a step did not run', async () => {
    await open();
    expect(screen.getAllByText('Ramesh Kumar')).toHaveLength(1);
    expect(screen.getByText('9800000001')).toBeInTheDocument();
    expect(await screen.findByText('Added to meaning search: Not done')).toBeInTheDocument();
    expect(screen.getByText('No provider is set.')).toBeInTheDocument();
  });

  it('offers to read a file again when a step failed or its service was not started, and only then', async () => {
    const usual = GET.getMockImplementation()!;
    let timeline = [{ id: 's1', stage: 'ANALYZE', status: 'SKIPPED', error: 'The names service is not started on this computer.', progress: null }];
    GET.mockImplementation(async (path: string) => {
      if (path === '/api/me/permissions') return ok([{ resource: 'evidence', action: 'upload' }]);
      return path === '/api/evidence/{id}/timeline' ? ok({ timeline }) : usual(path);
    });
    POST.mockResolvedValue(ok({ evidenceId: 'ev1' }));
    await open();
    expect(await screen.findByText('Names and numbers picked out: Not done')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Read again' }));
    expect(await screen.findByText(/^Asked for\./)).toBeInTheDocument();
    expect(POST).toHaveBeenCalledWith('/api/evidence/{id}/reprocess', expect.objectContaining({ params: { path: { id: 'ev1' } } }));
    cleanup();
    timeline = [{ ...timeline[0]!, status: 'COMPLETED' }];
    await open();
    expect(await screen.findByText('Names and numbers picked out: Done')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Read again' })).toBeNull();
  });

  it('says how far the reading of a long file is', async () => {
    const usual = GET.getMockImplementation()!;
    GET.mockImplementation(async (path: string) => path === '/api/evidence/{id}/timeline'
      ? ok({ timeline: [
        { id: 's1', stage: 'READ_PAGES', status: 'RUNNING', error: null, progress: { done: 120, total: 400 } },
        { id: 's2', stage: 'FILE_TIMES', status: 'COMPLETED', error: null, progress: null },
      ] })
      : usual(path));
    await open();
    expect(await screen.findByText('Pages read: Running, page 120 of 400')).toBeInTheDocument();
    expect(screen.getByText('Times in the file read: Done')).toBeInTheDocument();
  });

  it('asks for a fresh token and shows the page as a picture', async () => {
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'View file' }));
    expect(await screen.findByRole('img', { name: 'Page 1 of fir.pdf' })).toHaveAttribute('src', 'blob:page');
    expect(GET).toHaveBeenCalledWith(
      '/api/evidence/{id}/tile/{page}',
      expect.objectContaining({ params: { path: { id: 'ev1', page: '1' }, query: { token: 'tok1' } } }),
    );
  });

  it('says plainly when the stored file no longer matches', async () => {
    POST.mockResolvedValue(ok({ verified: false, stored: 'MISMATCH', ledger: 'MATCH' }));
    await open();
    fireEvent.click(await screen.findByRole('button', { name: 'Compare now' }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Stored fileCHANGED: it does not match'));
    expect(screen.getByRole('status')).toHaveTextContent('LedgerHolds the same fingerprint.');
  });

  it('never lets an unchanged file pass as confirmed by the ledger', async () => {
    POST.mockResolvedValue(ok({ verified: true, stored: 'MATCH', ledger: 'NOT_ANCHORED', copies: [{ id: 'c1', kind: 'PAGE_IMAGE', stored: 'MISMATCH' }] }));
    await open();
    fireEvent.click(await screen.findByRole('button', { name: 'Compare now' }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Stored fileUnchanged since it was received.'));
    expect(screen.getByRole('status')).toHaveTextContent('LedgerHolds nothing for this file, so it cannot confirm it.');
    expect(screen.getByRole('status')).toHaveTextContent('Copy (page image)CHANGED');
    expect(screen.getByRole('status')).toHaveTextContent('not who made it or whether it is true');
  });

  const kept = {
    received: { at: '2026-12-16T04:00:00Z', by: 'Asha Rao' }, scan: { state: 'CLEAN', scanner: 'ClamAV' },
    original: { state: 'KEPT', keptAt: '2026-12-16T04:01:00Z', comparedAt: '2026-12-17T04:00:00Z', matches: true },
    working: { state: 'MADE', madeAt: '2026-12-16T04:02:00Z', fromOriginal: true, comparedAt: '2026-12-18T04:00:00Z', matches: true },
  };
  const withKept = (howKept: object) => {
    const usual = GET.getMockImplementation()!;
    GET.mockImplementation(async (path: string, options: unknown) => {
      const result = await usual(path, options);
      if (path === '/api/evidence/{id}') Object.assign(result.data.data, { howKept });
      return result;
    });
  };
  const stepsShown = () => [...screen.getByRole('heading', { name: 'How this file is kept' }).parentElement!.querySelectorAll('li')].map((step) => step.textContent);

  it('shows the way of the file from receipt to the copy that is read', async () => {
    withKept(kept);
    await open();
    const [received, scan, original, working] = stepsShown();
    expect(received).toMatch(/^Received16 Dec 2026.*9:30.*, by Asha Rao$/);
    expect(scan).toBe('Virus checkNothing was found. Scanner: ClamAV');
    expect(original).toMatch(/^OriginalKept unchanged since 16 Dec 2026.* Nothing works on it\.Last compared on 17 Dec 2026.*: the same as received\.$/);
    expect(working).toMatch(/^Working copyMade on 16 Dec 2026.* from the original\. .*Last compared on 18 Dec 2026.*: the same as received\.$/);
  });

  it.each([
    [{ original: { state: 'WAITS', keptAt: null, comparedAt: null, matches: null }, working: { ...kept.working, state: 'NOT_MADE' }, scan: { state: 'SCAN_UNAVAILABLE', scanner: null } }, ['until a virus scan has cleared it', 'Not compared yet.', 'None yet.', 'no scanner could be asked']],
    [{ original: { state: 'STORED_BEFORE', keptAt: null, comparedAt: null, matches: null } }, ['Stored before this check existed.']],
    [{ original: { ...kept.original, state: 'DIFFERS', matches: false } }, ['something else was found in its place', 'NOT the file that was received']],
    [{ working: { ...kept.working, state: 'TOO_LARGE' } }, ['a temporary copy is made and compared first']],
    [{ working: { ...kept.working, fromOriginal: false } }, ['no virus scan has cleared it. Everything that reads']],
    [{ working: { ...kept.working, state: 'REMOVED' } }, ['It was removed, and is made again']],
  ])('says plainly where a file is not kept in the usual way %#', async (more, says) => {
    withKept({ ...kept, ...more });
    await open();
    for (const text of says) expect(stepsShown().join(' ')).toContain(text);
    // Nothing of how the server calls its places.
    expect(stepsShown().join(' ')).not.toMatch(/[A-Z]_[A-Z]|quarantine|storage|\bkey|SHA-/i);
  });

  it('says when a working copy had been changed, and looks at the file again', async () => {
    withKept(kept);
    POST.mockResolvedValue(ok({ verified: true, stored: 'MATCH', ledger: 'MATCH', working: 'REPLACED' }));
    await open();
    const asked = () => GET.mock.calls.filter(([path]) => path === '/api/evidence/{id}').length;
    const before = asked();
    fireEvent.click(await screen.findByRole('button', { name: 'Compare now' }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Working copyIT HAD BEEN CHANGED.'));
    await waitFor(() => expect(asked()).toBe(before + 1));
  });

  it('offers no comparison to somebody who may not ask for one', async () => {
    withKept(kept);
    const usual = GET.getMockImplementation()!;
    GET.mockImplementation(async (path: string, options: unknown) => (path === '/api/me/permissions' ? ok([{ resource: 'evidence', action: 'read' }]) : usual(path, options)));
    await open();
    expect(stepsShown()).toHaveLength(4);
    expect(screen.queryByRole('button', { name: 'Compare now' })).toBeNull();
  });

  /** The same file, as the server describes it in this scan state. */
  function withScan(scanState: string, locked: boolean, scanEngine: string | null = null) {
    const usual = GET.getMockImplementation()!;
    GET.mockImplementation(async (path: string, options: unknown) => {
      if (path === '/api/me/permissions') return ok([{ resource: 'evidence', action: 'upload' }]);
      if (path === '/api/evidence/cases/{caseId}') return ok({ items: [{ ...row, scanState, locked }] });
      if (path === '/api/evidence/{id}') return ok({ evidence: { ...row, sha256Hash: 'abc123', sizeBytes: '900', scanState, scanEngine, locked }, entities: [{ id: 'e1', label: 'accused', text: 'Ramesh Kumar' }] });
      return usual(path, options);
    });
  }

  it('shows the signature answers of a PDF beside its integrity', async () => {
    const usual = GET.getMockImplementation()!;
    GET.mockImplementation(async (path: string, options: unknown) => {
      const result = await usual(path, options);
      if (path === '/api/evidence/{id}') Object.assign(result.data.data, { signatureCheck: { state: 'NOT_CHECKED', checkedAt: null, error: null, report: null } });
      return result;
    });
    await open();
    expect(screen.getByRole('heading', { name: 'Signatures in the PDF' })).toBeInTheDocument();
    expect(screen.getByText(/have not been checked yet/)).toBeInTheDocument();
  });

  it('does not offer the page of a file no scan has cleared, and can ask for a scan', async () => {
    withScan('SCAN_UNAVAILABLE', true);
    POST.mockResolvedValue(ok({ scanState: 'SCAN_UNAVAILABLE' }));
    await open();
    expect(screen.queryByRole('button', { name: 'View file' })).not.toBeInTheDocument();
    expect(screen.getByText(/No virus scanner has checked this file. It opens once/)).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'Scan now' }));
    expect(await screen.findByText('The scan did not clear the file.')).toBeInTheDocument();
    expect(POST).toHaveBeenCalledWith('/api/evidence/{id}/scan', expect.objectContaining({ params: { path: { id: 'ev1' } } }));
  });

  it('says so when a file opens although nobody scanned it', async () => {
    withScan('SCAN_UNAVAILABLE', false);
    await open();
    expect(screen.getByRole('button', { name: 'View file' })).toBeInTheDocument();
    expect(screen.getByText(/only because this server allows unscanned files/)).toBeInTheDocument();
  });

  it('names a stand-in that let a file through, and says nothing after a real scan', async () => {
    withScan('CLEAN', false, 'stand-in, not a real virus scanner');
    await open();
    expect(screen.getByText(/No real virus scanner has checked this file/)).toBeInTheDocument();
    cleanup();
    withScan('CLEAN', false, 'clamav');
    await open();
    expect(screen.queryByText(/virus scanner has checked/)).not.toBeInTheDocument();
  });

  it('keeps a flagged file shut, without a second try', async () => {
    withScan('QUARANTINED', true);
    await open();
    expect(screen.getByText(/The virus scanner flagged this file/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'View file' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Scan now' })).not.toBeInTheDocument();
  });

  it('a recording too large for the scanner says so, shows its pictures and offers no scan or download', async () => {
    const answers = GET.getMockImplementation()!;
    const film = { ...row, detectedMimeType: 'video/mp4', scanState: 'TOO_LARGE_FOR_SCANNER', locked: true, sha256Hash: 'abc', sizeBytes: '9000000000' };
    GET.mockImplementation(async (path: string) => {
      if (path === '/api/me/permissions') return ok([{ resource: 'evidence', action: 'upload' }]);
      if (path === '/api/evidence/{id}') return ok({ evidence: film, entities: [{ id: 'e1', label: 'accused', text: 'Ramesh Kumar' }] });
      if (path === '/api/evidence/cases/{caseId}') return ok({ items: [film] });
      return answers(path);
    });
    await open();
    expect(screen.getByText(/larger than the scanner takes. It cannot be downloaded or exported/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Scan now' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /overview/i })).toBeInTheDocument();
    expect(screen.getAllByText('Too large for scanner').length).toBeGreaterThan(0);
  });

  it('says that the file was changed outside the application, and shows no page of it', async () => {
    const usual = GET.getMockImplementation()!;
    GET.mockImplementation(async (path: string, options: unknown) => path === '/api/evidence/{id}'
      ? ok({ evidence: { ...row, sha256Hash: 'abc123', sizeBytes: '900', scanState: 'CLEAN', locked: true, changedOutsideAt: '2026-12-22T04:40:00Z' }, entities: [{ id: 'e1', label: 'accused', text: 'Ramesh Kumar' }] })
      : usual(path, options));
    await open();
    expect(await screen.findByText(/This file was changed outside the application/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'View file' })).toBeNull();
  });
});
