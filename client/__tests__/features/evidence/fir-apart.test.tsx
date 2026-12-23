/** The FIR on the screen of a case: apart from the evidence, out of every list of proof, and a question where nobody has said what a file is. */
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Answer } from '@/features/agent-chat/components/answer';
import { CaseHealth } from '@/features/cases/components/overview/case-health';
import { EvidenceTab } from '@/features/cases/components/tabs/evidence-tab';
import { FileSheet } from '@/features/evidence/components/detail/file-sheet';

const api = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ apiClient: api, typedApiClient: api }));

const plain = { kind: 'EVIDENCE', checked: true, mayProve: true, question: null, note: null };
const row = (id: string, what: object) => ({
  id, originalFileName: `${id}.pdf`, detectedMimeType: 'application/pdf', processingStatus: 'COMPLETED', uploadedAt: '2026-12-16T04:00:00Z', what: { ...plain, ...what },
});
const items = [row('bill', {}), row('reply', {}), row('scan', { checked: false, mayProve: false, question: 'NOT_CHECKED' })];
const firs = [row('complaint', { kind: 'FIR', mayProve: false }), row('maybe', { kind: 'FIR_SUSPECTED', mayProve: false, question: 'LOOKS_LIKE_FIR' })];
const file = (id: string, more = {}) => ({
  id, fileName: `${id}.pdf`, uploadedAt: '2026-12-21T04:00:00.000Z', uploadedBy: 'A', beforeCase: false, scanState: 'CLEAN', locked: false, question: null, note: null, ofOtherMatter: false, answers: [], ...more,
});
const answered = { number: 1, answer: 'OTHER_MATTER', reason: 'Another station', by: 'Asha Rao', at: '2026-12-21T05:00:00.000Z' };
let fir: Record<string, unknown>;
let answers: Record<string, unknown>;

beforeEach(() => {
  fir = { current: file('complaint'), others: [], asked: [file('maybe', { question: 'LOOKS_LIKE_FIR' })], choices: [] };
  answers = {
    '/api/me/permissions': [{ resource: 'evidence', action: 'upload' }, { resource: 'case', action: 'update' }, { resource: 'case', action: 'startCheck' }],
    '/api/evidence/cases/{caseId}': { items, firs },
    '/api/cases/{caseId}/findings': { total: 0, findings: [], failedChecks: [] },
    '/api/cases/{caseId}/references': { items: [] },
    '/api/cases/{caseId}/source-links': { links: [], notCompared: [], graph: 'UP_TO_DATE' },
  };
  api.POST.mockReset();
  api.GET.mockReset().mockImplementation(async (path: string) => {
    const data = path === '/api/cases/{caseId}/fir' ? fir : answers[path];
    return data ? { data: { data }, response: { status: 200 } } : { error: { message: 'down' }, response: { status: 500 } };
  });
});
afterEach(cleanup);

const show = (node: React.ReactNode) =>
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{node}</QueryClientProvider>);
const names = (select: HTMLElement) => within(select).getAllByRole('option').map((option) => option.textContent);

describe('the FIR on the screen of its case', () => {
  it('stands in its own panel and not in the list of evidence or the files to compare', async () => {
    show(<EvidenceTab caseId="case-1" />);
    const panel = await screen.findByRole('region', { name: 'FIR of this case' });
    expect(await within(panel).findByText('complaint.pdf')).toBeInTheDocument();
    expect(within(panel).getByText(/not evidence/)).toBeInTheDocument();
    expect(await screen.findByText('bill.pdf')).toBeInTheDocument();
    expect(screen.getAllByText('complaint.pdf')).toHaveLength(1);
    expect(screen.getAllByText('maybe.pdf')).toHaveLength(1);

    fireEvent.click(await screen.findByRole('button', { name: 'Compare two files' }));
    expect(names(await screen.findByLabelText('Invoice'))).toEqual(['Choose a file', 'bill.pdf', 'reply.pdf']);
  });

  it('is offered in a link that cites, and only as the second file where one file speaks for another', async () => {
    show(<EvidenceTab caseId="case-1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Add a link' }));
    fireEvent.change(screen.getByLabelText('Kind of link'), { target: { value: 'CITES' } });
    expect(names(screen.getByLabelText('First file'))).toContain('complaint.pdf (FIR: what the complaint says)');
    fireEvent.change(screen.getByLabelText('Kind of link'), { target: { value: 'SUPPORTS' } });
    expect(names(screen.getByLabelText('First file'))).toEqual(['Choose a file', 'bill.pdf', 'reply.pdf']);
    expect(names(screen.getByLabelText('Second file'))).toEqual(['Choose a file', 'bill.pdf', 'reply.pdf', 'complaint.pdf (FIR: what the complaint says)']);
  });
});

describe('a file that looks like an FIR', () => {
  it('is asked about, needs a reason for "not an FIR", and sends how many answers were seen', async () => {
    show(<EvidenceTab caseId="case-1" />);
    expect(await screen.findByText(/This looks like an FIR. Is it the FIR of this case, an FIR of another matter, or not an FIR\?/)).toBeInTheDocument();
    const save = await screen.findByRole('button', { name: 'Save answer' });
    expect(save).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Answer for maybe.pdf'), { target: { value: 'NOT_FIR' } });
    expect(save).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Reason for the answer about maybe.pdf'), { target: { value: ' A letter that quotes one ' } });
    api.POST.mockResolvedValue({ data: { data: { ...fir, asked: [] } }, response: { status: 201 } });
    fireEvent.click(save);
    await waitFor(() => expect(api.POST).toHaveBeenCalledWith('/api/cases/{caseId}/fir/answers', expect.objectContaining({
      params: { path: { caseId: 'case-1' } }, body: { evidenceFileId: 'maybe', answer: 'NOT_FIR', reason: 'A letter that quotes one', answersSeen: 0 },
    })));
  });

  it('shows the refusal when another officer was faster', async () => {
    api.POST.mockResolvedValue({ error: { message: 'Another officer has answered. Look at it again.' }, response: { status: 409 } });
    show(<EvidenceTab caseId="case-1" />);
    fireEvent.change(await screen.findByLabelText('Answer for maybe.pdf'), { target: { value: 'THIS_CASE' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save answer' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Another officer has answered');
  });

  it('shows who said what, and lets it be corrected', async () => {
    fir = { current: null, others: [file('theirs', { ofOtherMatter: true, answers: [answered] })], asked: [], choices: [] };
    show(<EvidenceTab caseId="case-1" />);
    expect(await screen.findByText(/An FIR of another matter, said by Asha Rao on .*: Another station/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Make this the FIR of the case' })).toBeNull();
    fireEvent.click(await screen.findByRole('button', { name: 'Correct this answer' }));
    fireEvent.change(screen.getByLabelText('Answer for theirs.pdf'), { target: { value: 'THIS_CASE' } });
    api.POST.mockResolvedValue({ data: { data: fir }, response: { status: 201 } });
    fireEvent.click(screen.getByRole('button', { name: 'Save answer' }));
    await waitFor(() => expect(api.POST.mock.calls[0]![1].body).toEqual({ evidenceFileId: 'theirs', answer: 'THIS_CASE', answersSeen: 1 }));
  });

  it('is only shown to somebody who may not answer', async () => {
    answers['/api/me/permissions'] = [{ resource: 'evidence', action: 'read' }];
    show(<EvidenceTab caseId="case-1" />);
    expect(await screen.findByText(/This looks like an FIR/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save answer' })).toBeNull();
  });
});

describe('an FIR the rules did not recognise', () => {
  const openSheet = async (id: string, what: object) => {
    answers['/api/evidence/{id}'] = { evidence: { ...row(id, what), caseId: 'case-1', sha256Hash: 'ab', sizeBytes: '9' }, entities: [], textCheck: null };
    show(<FileSheet file={{ id, title: `${id}.pdf`, uploadedAt: '2026-12-16T04:00:00Z' }} onClose={() => {}} />);
    await screen.findByRole('heading', { name: 'How this file is kept' });
  };

  it('can be marked as one by an officer from the file itself', async () => {
    await openSheet('typed', {});
    fireEvent.click(await screen.findByRole('button', { name: 'This is an FIR' }));
    const choice = screen.getByLabelText('Answer for typed.pdf');
    expect(names(choice)).toEqual(['Choose an answer', 'The FIR of this case', 'An FIR of another matter']);
    fireEvent.change(choice, { target: { value: 'OTHER_MATTER' } });
    api.POST.mockResolvedValue({ data: { data: fir }, response: { status: 201 } });
    fireEvent.click(screen.getByRole('button', { name: 'Save answer' }));
    await waitFor(() => expect(api.POST.mock.calls[0]![1].body).toEqual({ evidenceFileId: 'typed', answer: 'OTHER_MATTER', answersSeen: 0 }));
  });

  it('is not offered where the panel of the FIR already asks, or to somebody who may not answer', async () => {
    await openSheet('maybe', { kind: 'FIR_SUSPECTED', mayProve: false, question: 'LOOKS_LIKE_FIR', note: 'This file looks like an FIR.' });
    expect(await screen.findByText('This file looks like an FIR.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'This is an FIR' })).toBeNull();
    cleanup();
    answers['/api/me/permissions'] = [{ resource: 'evidence', action: 'read' }];
    await openSheet('typed', {});
    expect(screen.queryByRole('button', { name: 'This is an FIR' })).toBeNull();
  });
});

describe('counts and answers', () => {
  it('give the FIR apart from the evidence', () => {
    render(<CaseHealth evidence={{ total: 3, byStatus: { COMPLETED: 3 }, fir: 1, looksLikeFir: 1 }} pendingReviews={0} />);
    expect(screen.getByText(/Apart from these: 1 FIR file \(the complaint, not evidence\)/)).toBeInTheDocument();
    expect(screen.getByText(/1 file looks like an FIR and waits/)).toBeInTheDocument();
  });

  it('name a passage of the FIR as what the complaint says', () => {
    const source = { label: 'C1', chunkId: 'a', evidenceFileId: 'complaint', fileName: 'complaint.pdf', page: 1, text: 'He took it.', fir: 'FIR (what the complaint says)' };
    render(<Answer message={{ id: '1', role: 'agent', content: 'He took it [C1].', sources: [source, { ...source, label: 'C2', fileName: 'bill.pdf', fir: null }] } as never} onOpenFile={() => {}} />);
    expect(screen.getAllByText('FIR (what the complaint says)')).toHaveLength(1);
  });
});
