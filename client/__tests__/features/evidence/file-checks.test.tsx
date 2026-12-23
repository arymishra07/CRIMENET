import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AmountCheck } from '@/features/evidence/api/amount-checks';
import { Decision } from '@/features/evidence/components/amounts/decision';
import { FileSheet } from '@/features/evidence/components/detail/file-sheet';

const { GET, POST } = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ apiClient: { GET, POST } }));

const PATH = '/api/cases/{caseId}/evidence/{evidenceFileId}/checks';
const at = '2026-12-22T06:30:00Z';
const ok = (data: unknown) => ({ data: { success: true, data }, response: { status: 200 } });
const refused = (status: number, message: string) => ({ error: { message }, response: { status } });
const place = (part: string, evidenceFileId = 'ev1', page: number | null = null, fileName = 'bill.pdf') => ({ part, evidenceFileId, page, fileName });
const check = (id: string, name: string, state: string, says: string, part = 'FILE') => ({ id, name, of: null, state, says, place: place(part), at: null, rule: null, findingId: null });
const side = (text: string, read: string, of = place('AMOUNTS')) => ({ check: 'Amounts compared', text, read, place: of, at, rule: { id: 'FIN-INVOICE-TOTAL', version: '2' } });
const clash = {
  key: 'VALUE_AGREES:f1:f2', kind: 'VALUE_AGREES', question: 'Does this value agree with the other papers?', of: 'Total of invoice R17', why: 'One of the papers can be wrong.', results: ['f1', 'f2'], state: 'OPEN', answer: null as unknown,
  sides: [side('The values agree.', 'Rs. 85,000.00', place('AMOUNTS', 'reply', 1, 'letter.pdf')), side('The values do not agree.', 'Rs. 25,000.00', place('TEXT', 'ev1', 2))],
};
const said = {
  headline: { state: 'CLASH', text: 'Checks do not agree: Does this value agree with the other papers?', clashes: 1, notRun: ['Virus scan', 'Signatures in the PDF'] },
  clashes: [clash],
  checks: [check('virus-scan', 'Virus scan', 'FAILED', 'The file could not be scanned.'), check('ledger', 'Fingerprint in the ledger', 'NO_PROBLEM_FOUND', 'The fingerprint is recorded.', 'INTEGRITY')],
  note: 'Each check answers one question of its own.',
};
let answer: () => unknown;

beforeEach(() => {
  answer = () => ok(said);
  GET.mockReset();
  POST.mockReset();
  GET.mockImplementation(async (path: string) => {
    if (path === PATH) return answer();
    if (path === '/api/me/permissions') return ok([{ resource: 'case', action: 'update' }]);
    if (path === '/api/evidence/{id}') {
      return ok({ evidence: { id: 'ev1', caseId: 'case-1', originalFileName: 'bill.pdf', detectedMimeType: 'application/pdf', processingStatus: 'COMPLETED', uploadedAt: at, sha256Hash: 'abc', sizeBytes: '9' }, entities: [] });
    }
    if (path === '/api/evidence/{id}/timeline') return ok({ timeline: [] });
    return refused(500, 'Not part of this test.');
  });
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(cleanup);

const inClient = (node: React.ReactNode) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{node}</QueryClientProvider>);
async function panel(onClose = vi.fn()) {
  inClient(<FileSheet file={{ id: 'ev1', title: 'bill.pdf', uploadedAt: at }} onClose={onClose} />);
  return within(await screen.findByRole('region', { name: 'Checks of this file' }));
}

describe('the checks of a file', () => {
  it('put the headline and what did not run first, then both answers of a clash, then every check', async () => {
    const view = await panel();
    const headline = await view.findByText('Checks do not agree: Does this value agree with the other papers?');
    expect(view.getByText('2 checks gave no result: Virus scan, Signatures in the PDF.')).toBeInTheDocument();
    const point = view.getByRole('listitem', { name: clash.question });
    expect(headline.compareDocumentPosition(point) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(point).toHaveTextContent('Total of invoice R17');
    for (const text of ['The values agree.', 'Rs. 85,000.00', 'letter.pdf, page 1', 'The values do not agree.', 'Rs. 25,000.00', 'One of the papers can be wrong.', 'No officer has decided on this yet.']) expect(point).toHaveTextContent(text);
    const list = view.getByRole('list', { name: 'All checks' });
    expect(point.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(list).getAllByRole('listitem').map((item) => item.textContent)).toEqual([expect.stringContaining('FailedVirus scan'), expect.stringContaining('No problem foundFingerprint in the ledger')]);
    expect(view.getByText('Each check answers one question of its own.')).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/\d ?%|\bscore\b|\bsafe\b|genuine/i);
    expect(GET).toHaveBeenCalledWith(PATH, expect.objectContaining({ params: { path: { caseId: 'case-1', evidenceFileId: 'ev1' }, query: {} } }));
  });

  it('lead to the place where a check is shown, in this panel or behind it', async () => {
    const onClose = vi.fn();
    const behind = document.body.appendChild(document.createElement('section'));
    behind.setAttribute('aria-label', 'Amount checks');
    const view = await panel(onClose);
    fireEvent.click(await view.findByRole('button', { name: 'Show under "How this file is kept"' }));
    expect(vi.mocked(Element.prototype.scrollIntoView).mock.contexts).toEqual([screen.getByRole('region', { name: 'How this file is kept' })]);
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(view.getByRole('button', { name: 'Show under "Amount checks"' }));
    expect(onClose).toHaveBeenCalled();
    await waitFor(() => expect(vi.mocked(Element.prototype.scrollIntoView).mock.contexts).toContain(behind));
    behind.remove();
  });

  it('say who decided with both answers in view, and keep both answers', async () => {
    answer = () => ok({ ...said, clashes: [{ ...clash, state: 'ANSWERED', answer: { by: 'Ravi Nair', at, reason: 'The reply is about another bill' } }] });
    const view = await panel();
    const point = await view.findByRole('listitem', { name: clash.question });
    expect(point).toHaveTextContent('Ravi Nair');
    expect(point).toHaveTextContent('The reply is about another bill');
    expect(point).toHaveTextContent('The values do not agree.');
    expect(point).not.toHaveTextContent('No officer has decided');
  });

  it('say that the file is locked, and offer no page of it', async () => {
    answer = () => ok({ ...said, headline: { state: 'LOCKED', text: 'This file is locked and cannot be opened.', clashes: 0, notRun: [] }, clashes: [{ ...clash, of: null, sides: clash.sides.map((one) => ({ ...one, read: null })) }] });
    const view = await panel();
    expect(await view.findByText('This file is locked and cannot be opened.')).toBeInTheDocument();
    expect(view.queryByText(/85,000/)).not.toBeInTheDocument();
    expect(view.queryByText(/gave no result/)).not.toBeInTheDocument();
  });

  it('wait, say that there is none, that you have no access, or that it failed', async () => {
    let give = (_value: unknown) => {};
    answer = () => new Promise((resolve) => { give = resolve; });
    const view = await panel();
    expect(await view.findByText('Loading the checks...')).toBeInTheDocument();
    give(ok({ headline: { state: 'NO_CHECKS', text: 'No check has given a result for this file.', clashes: 0, notRun: [] }, clashes: [], checks: [], note: 'n' }));
    expect(await view.findByText('No check has given a result for this file.')).toBeInTheDocument();
    expect(view.queryByRole('list')).not.toBeInTheDocument();
    cleanup();

    answer = () => refused(403, 'You have no access to this case');
    expect(await (await panel()).findByText('Only officers of this case see the checks of its files.')).toBeInTheDocument();
    cleanup();

    answer = () => refused(500, 'The database did not answer.');
    const broken = await panel();
    expect(await broken.findByText(/could not be loaded: The database did not answer\./)).toBeInTheDocument();
    answer = () => ok(said);
    fireEvent.click(broken.getByRole('button', { name: 'Try again' }));
    expect(await broken.findByText(said.headline.text)).toBeInTheDocument();
  });

  it('are not asked for with access to one file only', async () => {
    const all = GET.getMockImplementation()!;
    GET.mockImplementation(async (path: string) => (path === '/api/evidence/{id}'
      ? ok({ evidence: { id: 'ev1', originalFileName: 'bill.pdf', detectedMimeType: 'application/pdf', processingStatus: 'COMPLETED', uploadedAt: at }, entities: [] }) : all(path)));
    inClient(<FileSheet file={{ id: 'ev1', title: 'bill.pdf', uploadedAt: at }} onClose={() => {}} />);
    expect(await screen.findByText('How this file is kept')).toBeInTheDocument();
    expect(screen.queryByText('Checks of this file')).not.toBeInTheDocument();
    expect(GET).not.toHaveBeenCalledWith(PATH, expect.anything());
  });
});

describe('accepting a result that another check contradicts', () => {
  const result = {
    id: 'f1', reviews: [] as unknown[], decisionInForce: null,
    sources: [{ role: 'SUBJECT', observation: null, claim: { kind: 'invoice_total', observations: [{ evidenceFileId: 'ev1' }] } }],
  } as unknown as AmountCheck;
  async function form(given = result, name = 'Decide on this result') {
    const onOpen = vi.fn();
    inClient(<Decision check={given} caseId="case-1" onOpen={onOpen} />);
    fireEvent.click(await screen.findByRole('button', { name }));
    return onOpen;
  }
  const body = () => (POST.mock.calls.at(-1)![1] as { body: unknown }).body;

  it('shows both answers before it can be accepted, and says that they were in view', async () => {
    answer = () => ok({ ...said, clashes: [clash, { ...clash, key: 'IS_FIR:a:b', question: 'Is this file an FIR?', results: [] }] });
    POST.mockResolvedValue(ok({ id: 'x', sequence: 1 }));
    const onOpen = await form();
    expect(await screen.findByText('Another check says something else than this result.')).toBeInTheDocument();
    const point = screen.getByRole('listitem', { name: clash.question });
    expect(point).toHaveTextContent('Rs. 25,000.00');
    // A point in which this result has no part is not put to the officer here.
    expect(screen.queryByText('Is this file an FIR?')).not.toBeInTheDocument();
    fireEvent.click(within(point).getByRole('button', { name: 'Open page 1 of letter.pdf' }));
    expect(onOpen).toHaveBeenCalledWith({ id: 'reply', page: 1 });

    fireEvent.change(screen.getByLabelText('Reason for your decision'), { target: { value: 'The reply is about another bill' } });
    fireEvent.click(screen.getByRole('button', { name: 'Accept result' }));
    await waitFor(() => expect(body()).toEqual({ decision: 'ACCEPTED', reason: 'The reply is about another bill', expectedReviews: 0, clashesSeen: [clash.key] }));
    expect(GET).toHaveBeenCalledWith(PATH, expect.objectContaining({ params: { path: { caseId: 'case-1', evidenceFileId: 'ev1' }, query: { accepting: 'f1' } } }));
  });

  it('says when they could not be loaded, claims nothing, and asks again after the server refused', async () => {
    answer = () => refused(500, 'The database did not answer.');
    POST.mockResolvedValue(refused(409, 'Another check says something else than this result: Does this value agree with the other papers?'));
    await form();
    expect(await screen.findByText(/Whether another check says something else could not be loaded/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Reason for your decision'), { target: { value: 'Mine' } });
    answer = () => ok(said);
    fireEvent.click(screen.getByRole('button', { name: 'Accept result' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Another check says something else');
    expect(body()).toEqual({ decision: 'ACCEPTED', reason: 'Mine', expectedReviews: 0 });
    expect(await screen.findByRole('listitem', { name: clash.question })).toBeInTheDocument();
    expect(screen.getByLabelText('Reason for your decision')).toHaveValue('Mine');
  });

  it('keeps with the decision what the officer had in view', async () => {
    const reviews = [{ id: 'd1', sequence: 1, decision: 'ACCEPTED', reason: 'Another bill', reviewer: { id: 'u1', name: 'Ravi Nair' }, createdAt: at, secondOfficer: 'NOT_NEEDED', answer: null, clashesSeen: [{ key: clash.key, question: clash.question }] }];
    await form({ ...result, reviews, decisionInForce: 1 } as unknown as AmountCheck, 'Decide again');
    expect(screen.getByRole('list', { name: 'Decisions of officers' })).toHaveTextContent('In view when accepting, where checks do not agree: Does this value agree with the other papers?');
  });

  it('sends no such word when a result is dismissed', async () => {
    POST.mockResolvedValue(ok({ id: 'x', sequence: 1 }));
    await form();
    await screen.findByText('Another check says something else than this result.');
    fireEvent.change(screen.getByLabelText('Reason for your decision'), { target: { value: 'Wrong bill' } });
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss result' }));
    await waitFor(() => expect(body()).toEqual({ decision: 'DISMISSED', reason: 'Wrong bill', expectedReviews: 0 }));
  });
});
