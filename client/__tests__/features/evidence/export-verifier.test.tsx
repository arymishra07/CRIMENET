import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ExportVerifier } from '@/features/evidence/components/integrity/export-verifier';
import { apiClient } from '@/lib/api/client';

vi.mock('@/lib/api/client', () => ({ apiClient: { POST: vi.fn() } }));
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));

const post = vi.mocked(apiClient.POST) as unknown as ReturnType<typeof vi.fn>;

const verdict = (overrides: object = {}) => ({
  data: {
    data: {
      verdict: 'authentic',
      signature: 'valid',
      files: [{ name: 'a.txt', status: 'match' }],
      unexpected: [],
      manifestHash: 'ab',
      issued: { exportId: 'e1', completedAt: null },
      ledger: 'matches',
      checkedAt: '2026-12-16T04:00:00Z',
      ...overrides,
    },
  },
});

function submit() {
  const client = new QueryClient();
  render(
    <QueryClientProvider client={client}>
      <ExportVerifier />
    </QueryClientProvider>,
  );
  const input = screen.getByLabelText('Export package (.zip)');
  fireEvent.change(input, { target: { files: [new File(['x'], 'case.zip')] } });
  fireEvent.submit(input.closest('form')!);
}

describe('ExportVerifier', () => {
  beforeEach(() => {
    post.mockReset();
  });

  it('sends the chosen package and shows the verdict', async () => {
    post.mockResolvedValue(verdict());
    submit();
    expect(await screen.findByRole('status')).toHaveTextContent('Unchanged since it was signed');
    const [path, options] = post.mock.calls[0]!;
    expect(path).toBe('/api/exports/verify');
    expect((options as { bodySerializer: () => FormData }).bodySerializer().get('package')).toBeInstanceOf(File);
  });

  it('names what does not match', async () => {
    post.mockResolvedValue(verdict({ verdict: 'tampered', files: [{ name: 'a.txt', status: 'altered' }], unexpected: ['evidence/b.txt'] }));
    submit();
    expect(await screen.findByRole('status')).toHaveTextContent('does not match');
    expect(screen.getByText('a.txt: Altered')).toBeInTheDocument();
    expect(screen.getByText('evidence/b.txt: not listed in the manifest')).toBeInTheDocument();
  });

  it.each([
    ['an error response', () => Promise.resolve({ error: { message: 'Signing is not configured.' } }), 'Signing is not configured.'],
    ['a network failure', () => Promise.reject(new Error('offline')), 'offline'],
    ['an answer without a verdict', () => Promise.resolve({ data: { data: {} } }), 'nothing was checked'],
  ])('shows no verdict on %s', async (_name, reply, message) => {
    post.mockImplementation(reply);
    submit();
    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });
});
