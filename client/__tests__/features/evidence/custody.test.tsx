import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FileSheet } from '@/features/evidence/components/detail/file-sheet';

const { GET, POST } = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ apiClient: { GET, POST } }));

const ok = (data: unknown) => ({ data: { success: true, data }, response: { status: 200 } });
const stored = {
  id: 'ev1', originalFileName: 'fir.pdf', detectedMimeType: null, processingStatus: 'COMPLETED',
  uploadedAt: '2026-12-16T04:00:00Z', sizeBytes: '900', origin: 'UPLOAD', uploadedById: 'user-7',
  sha256Hash: 'a'.repeat(64), sha512Hash: 'b'.repeat(128), ledgerTxId: 'anchor-1',
};

function show(evidence: Record<string, unknown> = stored) {
  GET.mockImplementation(async (path: string) => {
    if (path === '/api/me/permissions') return ok([{ resource: 'evidence', action: 'verify' }]);
    if (path === '/api/evidence/{id}') return ok({ evidence, entities: [] });
    return ok({ timeline: [] });
  });
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <FileSheet file={{ id: 'ev1', title: 'fir.pdf', uploadedAt: stored.uploadedAt }} onClose={() => {}} />
    </QueryClientProvider>,
  );
}
const askLedger = async () => fireEvent.click(await screen.findByRole('button', { name: 'Show ledger proof' }));

beforeEach(() => {
  GET.mockReset();
  POST.mockReset();
});
afterEach(cleanup);

describe('chain of custody', () => {
  it('lists what was recorded, with both fingerprints', async () => {
    show();
    expect(await screen.findByText('Received')).toBeInTheDocument();
    expect(screen.getByText('Uploaded to the case')).toBeInTheDocument();
    expect(screen.getByText('By account user-7')).toBeInTheDocument();
    expect(screen.getByText('Fingerprint recorded on the ledger')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Copy hash' })).toHaveLength(2);
  });

  it('does not claim a ledger record that was never written', async () => {
    show({ ...stored, ledgerTxId: null });
    expect(await screen.findByText('Not yet recorded on the ledger')).toBeInTheDocument();
    expect(screen.queryByText('Fingerprint recorded on the ledger')).not.toBeInTheDocument();
  });

  it('says when the ledger could not be reached, or holds something else', async () => {
    show({ ...stored, ledgerTxId: null, ledgerState: 'FAILED' });
    expect(await screen.findByText(/Not recorded: the ledger could not be reached/)).toBeInTheDocument();
    cleanup();
    show({ ...stored, ledgerState: 'CONFLICT' });
    expect(await screen.findByText('The ledger holds a different fingerprint for this file')).toBeInTheDocument();
  });

  it('asks the ledger for this file and fingerprint', async () => {
    POST.mockResolvedValue(ok({ verified: true, seq: 41, entryHash: 'c'.repeat(64) }));
    show();
    await askLedger();
    expect(await screen.findByText('Ledger entry 41 holds this fingerprint.')).toBeInTheDocument();
    expect(POST).toHaveBeenCalledWith(
      '/api/ledger/verify-hash',
      expect.objectContaining({ body: { resourceType: 'EvidenceFile', resourceId: 'ev1', payloadHash: stored.sha256Hash } }),
    );
  });

  it('says so when the ledger holds something else, or nothing', async () => {
    POST.mockResolvedValueOnce(ok({ verified: false, seq: 41, entryHash: 'c'.repeat(64) }));
    POST.mockResolvedValueOnce(ok({ verified: false, reason: 'No ledger entry found' }));
    show();
    await askLedger();
    expect(await screen.findByText('Ledger entry 41 holds a different fingerprint.')).toBeInTheDocument();
    await askLedger();
    expect(await screen.findByText('The ledger has no entry for this file.')).toBeInTheDocument();
  });

  it('draws no history for a viewer who was sent no fingerprint', async () => {
    show({ id: 'ev1', originalFileName: 'fir.pdf', detectedMimeType: null });
    await screen.findByText('Picked out of the file');
    expect(screen.queryByText('Chain of custody')).not.toBeInTheDocument();
  });
});
