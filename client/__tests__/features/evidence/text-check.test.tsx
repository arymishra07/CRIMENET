import React from 'react';
import { render, screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readingNote } from '@/features/evidence/api/text-check';
import { FileSheet } from '@/features/evidence/components/detail/file-sheet';

const { GET } = vi.hoisted(() => ({ GET: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ apiClient: { GET, POST: vi.fn() } }));

const ok = (data: unknown) => ({ data: { success: true, data }, response: { status: 200 } });
const check = {
  pages: [
    { page: 1, notCompared: null }, { page: 2, notCompared: null }, { page: 3, notCompared: 'time' }, { page: 4, notCompared: 'no_text' },
  ],
  same: 12,
  different: [{ kind: 'number', field: 'firNumber', status: 'different', file: '0043', picture: '0042', page: 1 }],
  oneOnly: [
    { kind: 'amount', status: 'file_only', file: '85,000.00', picture: '86,O00', unclear: true, page: 2 },
    { kind: 'account', status: 'picture_only', file: null, picture: '00912345678012', page: 2 },
    { kind: 'text', field: 'actsAndSections', status: 'picture_only', file: null, picture: 'An invented act, 2023 3032)', unclear: true, page: 2 },
  ],
  notListed: 0,
  fir: {
    fields: [
      { name: 'firNumber', status: 'different', value: null, file: '0043', picture: '0042', page: 1 },
      { name: 'policeStation', status: 'same', value: 'नमूनापुर', file: 'नमूनापुर', picture: 'नमूनापुर', page: 1 },
    ],
    missing: ['actsAndSections', 'narrative'],
    narrative: null,
  },
};
let textCheck: unknown;
let permissions: unknown[];

beforeEach(() => {
  textCheck = check;
  permissions = [{ resource: 'case', action: 'create' }];
  URL.createObjectURL = vi.fn(() => 'blob:page');
  URL.revokeObjectURL = vi.fn();
  Element.prototype.scrollIntoView = vi.fn();
  GET.mockReset().mockImplementation(async (path: string) => {
    if (path === '/api/me/permissions') return ok(permissions);
    if (path === '/api/evidence/{id}') {
      return ok({ evidence: { id: 'ev1', originalFileName: 'fir.pdf', detectedMimeType: 'application/pdf', sha256Hash: 'ab', sizeBytes: '9' }, entities: [], textCheck });
    }
    if (path === '/api/evidence/{id}/timeline') return ok({ timeline: [] });
    if (path === '/api/evidence/{id}/viewer-session') return ok({ tokenId: 'tok', totalPages: 4 });
    return { data: new Blob(['png']), response: { status: 200 } };
  });
});
afterEach(cleanup);

async function open() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <FileSheet file={{ id: 'ev1', title: 'fir.pdf', uploadedAt: '2026-12-16T04:00:00Z' }} onClose={() => {}} />
    </QueryClientProvider>,
  );
  return within((await screen.findByRole('heading', { name: 'Text of the file and its pages' })).closest('section')!);
}

describe('the text of a file and its pages', () => {
  it('names both readings of a value in dispute and opens its page', async () => {
    const section = await open();
    const item = section.getByText(/FIR number: the text says/).closest('li')!;
    expect(item).toHaveTextContent('FIR number: the text says 0043, the page shows 0042');
    fireEvent.click(within(item).getByRole('button', { name: 'Open page 1' }));
    expect(await screen.findByText('Page 1 of 4')).toBeInTheDocument();
  });

  it('says of a value that only the picture has, and not clearly, that it is a guess', async () => {
    textCheck = {
      ...check, oneOnly: [{ kind: 'text', field: 'policeStation', status: 'picture_only', file: null, picture: 'Nomunapur', unclear: true, page: 2 }],
    };
    const section = await open();
    expect(section.getByText(/Police station: Nomunapur/)).toHaveTextContent('Police station: Nomunapur, a guess: on the page only, and not clear there');
    expect(readingNote({ status: 'picture_only', file: null, picture: 'Nomunapur', unclear: true })).toBe('Read from the picture of the page only, and it is not clear there. It may say "Nomunapur".');
  });

  it('says which pages were compared, and never counts a late page among them', async () => {
    const section = await open();
    expect(section.getByText('Compared: pages 1 to 2.')).toBeInTheDocument();
    expect(section.getByText('Not compared, because time ran out: page 3.')).toBeInTheDocument();
    expect(section.getByText('No text in the file, so only the picture was read: page 4.')).toBeInTheDocument();
    expect(section.getByText('The same in both: 12.')).toBeInTheDocument();
  });

  it('names pages nobody could read, also beside the fields that were not found, and pages that were turned', async () => {
    textCheck = {
      ...check,
      pages: [{ page: 1, notCompared: null }, { page: 2, notCompared: 'no_text', turned: 180 }, { page: 3, notCompared: 'not_read' }, { page: 4, notCompared: 'unreadable' }],
      fir: { ...check.fir, unread: [3, 4] },
    };
    const section = await open();
    expect(section.getByText('Could not be read at all, so nothing is known of what is there: page 3.')).toBeInTheDocument();
    expect(section.getByText(/^Could not be read: no text could be made out in the picture.*: page 4\.$/)).toBeInTheDocument();
    expect(section.getByText('Read after turning, because the picture lies on its side or upside down: page 2.')).toBeInTheDocument();
    expect(screen.getByText('Could not be read: pages 3 to 4. Look there yourself, because something may be missing here.')).toBeInTheDocument();
  });

  it('keeps what only one of them could read apart', async () => {
    const section = await open();
    expect(section.getByText('Read in one of the two only: 3')).toBeInTheDocument();
    expect(section.getByText(/Acts and sections: An invented act, 2023 3032\)/)).toHaveTextContent('a guess: on the page only, and not clear there');
    expect(section.getByText(/Amount: 85,000.00/)).toHaveTextContent('in the text. The page is not clear there and may say 86,O00');
    expect(section.getByText(/Account number: 00912345678012/)).toHaveTextContent('on the page only');
  });

  it('claims nothing for a file read before', async () => {
    textCheck = null;
    const section = await open();
    expect(section.getByText(/Not compared yet/)).toBeInTheDocument();
    expect(section.queryByText(/same in both/)).not.toBeInTheDocument();
  });

  it('lists what the report lacks and leads to a new case', async () => {
    await open();
    expect(screen.getByText('Not found in the report: Acts and sections, Account of the complainant.')).toBeInTheDocument();
    expect(await screen.findByRole('link', { name: 'Register a new case from this report' })).toHaveAttribute('href', '/cases/new?fir=ev1');
    cleanup();
    permissions = [];
    await open();
    await waitFor(() => expect(GET).toHaveBeenCalledWith('/api/me/permissions'));
    expect(screen.queryByRole('link', { name: /Register a new case/ })).not.toBeInTheDocument();
  });
});
