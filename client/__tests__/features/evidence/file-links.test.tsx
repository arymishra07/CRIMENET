import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EvidenceTab } from '@/features/cases/components/tabs/evidence-tab';
import { SourceCount } from '@/features/evidence/components/links/source-count';
import { linkLabel } from '@/features/link-chart/model';

const { GET, POST } = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ apiClient: { GET, POST } }));

const ok = (data: unknown) => ({ data: { success: true, data }, response: { status: 200 } });
const LIST = '/api/cases/{caseId}/source-links';
const row = (id: string, originalFileName: string) => ({ id, originalFileName, detectedMimeType: 'application/pdf', processingStatus: 'COMPLETED', uploadedAt: '2026-06-01T04:00:00Z' });
const end = (id: string, fileName: string) => ({ id, fileName, uploadedAt: '2026-06-01T04:00:00Z' });
const [march, scan, letter] = [end('f1', 'march.pdf'), end('f2', 'scan.pdf'), end('f3', 'letter.pdf')];
const review = (sequence: number, decision: string, name: string, reason: string) => ({ sequence, decision, reason, createdAt: '2026-06-02T04:00:00Z', reviewer: { id: name, name } });
const candidate = {
  id: 'l1', kind: 'DUPLICATE_OF', state: 'CANDIDATE', from: scan, to: march, reviews: [],
  proposed: { by: null, at: '2026-06-01T05:00:00Z', reason: null, likeness: { how: 'TEXT', same: false, onlyInFrom: ['25,000'], onlyInTo: ['85,000'] } },
};
const accepted = {
  id: 'l2', kind: 'CONTRADICTS', state: 'ACCEPTED', from: letter, to: march, reviews: [review(1, 'ACCEPTED', 'Officer One', 'The totals differ')],
  proposed: { by: { id: 'u', name: 'Officer Two' }, at: '2026-06-01T05:00:00Z', reason: 'See line 3', likeness: null },
};
let data: { links: unknown[]; notCompared: unknown[]; graph: string };
let permissions: unknown[];

beforeEach(() => {
  data = { links: [accepted, candidate], notCompared: [], graph: 'UP_TO_DATE' };
  permissions = [{ resource: 'case', action: 'update' }];
  POST.mockReset().mockResolvedValue(ok({ id: 'r1', sequence: 1 }));
  GET.mockReset().mockImplementation(async (path: string) => {
    if (path === '/api/me/permissions') return ok(permissions);
    if (path === '/api/evidence/cases/{caseId}') return ok({ items: [row('f1', 'march.pdf'), row('f2', 'scan.pdf'), row('f3', 'letter.pdf')] });
    if (path === LIST) return ok(data);
    if (path === '/api/cases/{caseId}/findings') return ok({ total: 0, findings: [], failedChecks: [] });
    if (path === '/api/evidence/{id}') return ok({ evidence: { ...row('f1', 'march.pdf'), sha256Hash: '', sizeBytes: '9' }, entities: [] });
    if (path === '/api/evidence/{id}/timeline') return ok({ timeline: [] });
    throw new Error(path);
  });
});
afterEach(cleanup);

async function section() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <EvidenceTab caseId="case-1" />
    </QueryClientProvider>,
  );
  const panel = within(await screen.findByRole('region', { name: 'Links between files' }));
  await waitFor(() => expect(panel.queryByText('Loading...')).not.toBeInTheDocument());
  return panel;
}

describe('links between the files of a case', () => {
  it('show the kind, the state, why each was proposed and who decided, undecided ones first', async () => {
    const panel = await section();
    const [first, second] = [panel.getByRole('listitem', { name: 'scan.pdf is a copy of march.pdf' }), panel.getByRole('listitem', { name: 'letter.pdf contradicts march.pdf' })];
    expect(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(first).toHaveTextContent('Needs a decision');
    expect(first).toHaveTextContent('Most of the text and of the numbers in both files is the same.');
    expect(first).toHaveTextContent('Numbers only in scan.pdf: 25,000');
    expect(first).toHaveTextContent('Numbers only in march.pdf: 85,000');
    expect(second).toHaveTextContent('Accepted');
    expect(second).toHaveTextContent('Added by Officer Two');
    expect(second).toHaveTextContent('Officer One');
    expect(second).toHaveTextContent('"The totals differ"');
    expect(panel.queryByText(/%|score/i)).not.toBeInTheDocument();
  });

  it('open both files', async () => {
    const link = within((await section()).getByRole('listitem', { name: /is a copy of/ }));
    expect(link.getByRole('button', { name: 'Open scan.pdf' })).toBeInTheDocument();
    fireEvent.click(link.getByRole('button', { name: 'Open march.pdf' }));
    expect(await screen.findByRole('dialog', { name: 'march.pdf' })).toBeInTheDocument();
  });

  it('are accepted with a reason, and the focus goes back to the link', async () => {
    const panel = await section();
    fireEvent.click(await panel.findByRole('button', { name: 'Accept: scan.pdf is a copy of march.pdf' }));
    const reason = panel.getByRole('textbox', { name: 'Reason for accepting this link' });
    expect(reason).toHaveFocus();
    expect(panel.getByRole('button', { name: 'Accept this link' })).toBeDisabled();
    fireEvent.change(reason, { target: { value: ' Same stamp ' } });
    fireEvent.click(panel.getByRole('button', { name: 'Accept this link' }));
    await waitFor(() => expect(POST).toHaveBeenCalledWith(`${LIST}/{id}/reviews`, expect.objectContaining({
      params: { path: { caseId: 'case-1', id: 'l1' } }, body: { decision: 'ACCEPTED', reason: 'Same stamp', expectedReviews: 0 },
    })));
    await waitFor(() => expect(panel.getByRole('listitem', { name: /is a copy of/ })).toHaveFocus());
  });

  it('that are accepted can be dismissed later, on top of the first decision', async () => {
    const panel = await section();
    fireEvent.click(await panel.findByRole('button', { name: 'Dismiss: letter.pdf contradicts march.pdf' }));
    expect(panel.queryByRole('button', { name: 'Accept: letter.pdf contradicts march.pdf' })).not.toBeInTheDocument();
    fireEvent.change(panel.getByRole('textbox'), { target: { value: 'Another month' } });
    fireEvent.click(panel.getByRole('button', { name: 'Dismiss this link' }));
    await waitFor(() => expect(POST.mock.calls[0][1].body).toEqual({ decision: 'DISMISSED', reason: 'Another month', expectedReviews: 1 }));
  });

  it('show the other decision when somebody was faster', async () => {
    const panel = await section();
    fireEvent.click(await panel.findByRole('button', { name: /^Accept: scan/ }));
    fireEvent.change(panel.getByRole('textbox'), { target: { value: 'Same stamp' } });
    POST.mockResolvedValue({ error: { message: 'Another decision was recorded in the meantime. Read it before you decide.' }, response: { status: 409 } });
    data = { ...data, links: [{ ...candidate, state: 'DISMISSED', reviews: [review(1, 'DISMISSED', 'Officer Three', 'Two stamps')] }] };
    fireEvent.click(panel.getByRole('button', { name: 'Accept this link' }));
    expect(await panel.findByRole('alert')).toHaveTextContent('Read it before you decide');
    expect(await panel.findByText(/Officer Three/)).toHaveTextContent('"Two stamps"');
  });

  it('are only read by somebody who may not change the case', async () => {
    permissions = [{ resource: 'evidence', action: 'read' }];
    const panel = await section();
    expect(panel.getByRole('button', { name: 'Open scan.pdf' })).toBeInTheDocument();
    expect(panel.queryByRole('button', { name: /Accept|Dismiss|Add a link/ })).not.toBeInTheDocument();
  });

  it('can be shown for one file', async () => {
    const panel = await section();
    fireEvent.change(panel.getByRole('combobox', { name: 'Show links of' }), { target: { value: 'f3' } });
    expect(panel.queryByRole('listitem', { name: /is a copy of/ })).not.toBeInTheDocument();
    expect(panel.getByRole('listitem', { name: /contradicts/ })).toBeInTheDocument();
  });

  it('can be added by an officer', async () => {
    const panel = await section();
    fireEvent.click(await panel.findByRole('button', { name: 'Add a link' }));
    fireEvent.change(panel.getByRole('combobox', { name: 'First file' }), { target: { value: 'f3' } });
    fireEvent.change(panel.getByRole('combobox', { name: 'Kind of link' }), { target: { value: 'CITES' } });
    fireEvent.change(panel.getByRole('combobox', { name: 'Second file' }), { target: { value: 'f1' } });
    fireEvent.change(panel.getByRole('textbox', { name: 'Why these files belong together' }), { target: { value: 'Names it in line 2' } });
    fireEvent.click(panel.getByRole('button', { name: 'Add this link' }));
    await waitFor(() => expect(POST).toHaveBeenCalledWith(LIST, expect.objectContaining({ body: { fromFileId: 'f3', toFileId: 'f1', kind: 'CITES', reason: 'Names it in line 2' } })));
    expect(await panel.findByRole('button', { name: 'Add a link' })).toBeInTheDocument();
  });

  it('stay listed when the graph is away, which is said and never shown as "no links"', async () => {
    data = { ...data, graph: 'NOT_UP_TO_DATE' };
    const panel = await section();
    expect(panel.getByRole('status')).toHaveTextContent('The graph database is not up to date with these links. This list is complete.');
    expect(panel.getByRole('listitem', { name: /contradicts/ })).toBeInTheDocument();
    expect(panel.queryByText(/No links between files/)).not.toBeInTheDocument();
  });

  it('say when there are none, which files were not searched, and when they cannot be loaded', async () => {
    data = { links: [], notCompared: [{ id: 'f9', fileName: 'calls.csv' }], graph: 'UP_TO_DATE' };
    const panel = await section();
    expect(panel.getByText('No links between files are recorded or proposed in this case.')).toBeInTheDocument();
    expect(panel.getByText('calls.csv')).toBeInTheDocument();
    cleanup();
    const working = GET.getMockImplementation()!;
    GET.mockImplementation(async (path: string) => (path === LIST ? { error: { message: 'down' }, response: { status: 500 } } : working(path)));
    const failed = await section();
    expect(failed.getByRole('status')).toHaveTextContent('could not be loaded');
    expect(failed.queryByText(/No links between files/)).not.toBeInTheDocument();
    expect(failed.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });
});

describe('the number of sources behind a result', () => {
  const text = (count: object) => {
    const { container } = render(<SourceCount count={count as never} />);
    return container.textContent;
  };

  it('counts copies once and never calls two sources independent', () => {
    expect(text({ files: 4, atMost: 2, independence: 'NOT_KNOWN', undecidedCopies: 0 })).toBe(
      'Rests on 4 files from at most 2 separate sources. Versions, copies and parts of one document are counted once. It is not known whether these sources are independent of each other.',
    );
    expect(text({ files: 3, atMost: 1, independence: 'ONE_SOURCE', undecidedCopies: 0 })).toContain('3 files that count as one source');
    expect(text({ files: 1, atMost: 1, independence: 'ONE_SOURCE', undecidedCopies: 0 })).toBe('Rests on 1 file, so on one source.');
  });

  it('says when a possible copy is not decided', () => {
    expect(text({ files: 2, atMost: 2, independence: 'NOT_KNOWN', undecidedCopies: 1 })).toContain('A possible copy among them still needs a decision, so there may be fewer sources.');
  });
});

it('a link between files carries its own words on the case graph', () => {
  const link = { id: 'x', source: 'f2', target: 'f1', kind: 'file-link' as const, note: 'copy of', confirmed: true, evidenceIds: [], events: [] };
  expect(linkLabel(link)).toBe('copy of');
});
