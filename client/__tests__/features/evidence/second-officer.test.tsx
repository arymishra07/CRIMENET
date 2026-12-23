import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EvidenceTab } from '@/features/cases/components/tabs/evidence-tab';

const { GET, POST } = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ apiClient: { GET, POST } }));

const ok = (data: unknown) => ({ data: { success: true, data }, response: { status: 200 } });
const at = '2026-12-22T07:00:00Z';
const ravi = { id: 'u1', name: 'Ravi Nair' };
const file = (id: string, originalFileName: string) => ({ id, originalFileName, detectedMimeType: 'application/pdf', processingStatus: 'COMPLETED', uploadedAt: at });
const RECT = [100, 200, 180, 210];
const run = (topic: string) => ({ id: topic, topic, replaced: false, finishedAt: at, startedById: 'u1', method: 'exact-amounts' });
const claim = (kind: string, evidenceFileId: string, rawValue: string) => ({
  id: `c-${evidenceFileId}`, kind, scope: {}, normalizedValue: '1', unit: 'INR', run: { ...run('read'), method: 'labelled-values' },
  observations: [{ id: `o-${evidenceFileId}`, kind, rawValue, evidenceFileId, locator: { kind: 'page', page: 1, rect: RECT } }],
});
const asRead = {
  id: 'f1', caseId: 'case-1', ruleId: 'FIN-INVOICE-TOTAL', outcome: 'SUPPORTED', run: run('invoice-total:a:b'), sourcesReplaced: false, reviews: [] as unknown[], conflicts: [], nextStep: 'Look.',
  basis: 'AS_READ', corrections: [] as unknown[], correctionState: null as string | null, decisionInForce: null, contests: [] as unknown[],
  requirements: [{ id: 'revision', name: 'Same revision' }, { id: 'pages', name: 'All pages are there and could be read' }],
  scope: { checked: 'invoice_total', invoiceId: 'KT/204-26', revision: '0' },
  detail: { rule: { id: 'FIN-INVOICE-TOTAL', version: '1' }, rounding: 'EXACT', reasons: [], arithmetic: null },
  sources: [{ role: 'SUBJECT', claim: claim('invoice_total', 'a', 'Rs. 1,23,900.00') }, { role: 'SUPPORTS', claim: claim('supplier_confirmed_total', 'b', 'INR 123,900.00') }],
};
const correction = {
  id: 'k1', evidenceFileId: 'a', field: 'total', read: '123900.00', corrected: '124900.00', typed: 'Rs. 1,24,900.00', locator: { kind: 'page', page: 1 }, why: 'I read it so', by: ravi, at,
  comparison: { state: 'DOES_NOT_MATCH', code: 'BOTH_SAY_OTHERWISE', because: 'Both say something else there.', text: 'Rs. 1,23,900.00', picture: null },
  standing: 'STANDS', withdrawn: null, secondOfficer: 'WAITING', answer: null, counts: false,
};
const corrected = { ...asRead, id: 'f2', outcome: 'CONTRADICTED', run: run('invoice-total:a:b:corrected'), basis: 'WITH_CORRECTION', correctionState: 'WAITING', corrections: [correction] };
const contest = {
  id: 'x1', findingId: 'f1', outcome: 'SUPPORTED', says: 'CONTRADICTED', reason: 'My sum', by: ravi, at, checkedAt: at, standing: 'STANDS', error: null as string | null, state: 'DIFFER', secondOfficer: 'WAITING', answer: null,
  basis: { kind: 'CALCULATION', text: 'By this calculation: 2 + 2 = 5', evidenceFileId: null, locator: null, correctionId: null },
  recheck: {
    answer: 'RESULT_STANDS', outcome: 'SUPPORTED', because: '2 + 2 = 4, not 5. Worked out again, the rule still says that the values agree.', missing: [], nextStep: 'A second officer looks at both views.',
    steps: [{ what: 'The calculation of the officer', found: '2 + 2 = 4, not 5', holds: false, places: [] }, { what: 'Read again in invoice.pdf', found: 'INR 1,23,900.00', holds: true, places: [{ evidenceFileId: 'a', locator: { kind: 'page', page: 1 } }] }],
  } as object | null,
};
let findings: unknown[];
let second: { corrections: unknown[]; waiting: unknown[]; askedBy: string };
let rights: unknown[];

beforeEach(() => {
  findings = [asRead];
  second = { corrections: [], waiting: [], askedBy: 'u1' };
  rights = [{ resource: 'case', action: 'update' }];
  GET.mockReset();
  POST.mockReset();
  GET.mockImplementation(async (path: string) => {
    if (path === '/api/me/permissions') return ok(rights);
    if (path === '/api/evidence/cases/{caseId}') return ok({ items: [file('a', 'invoice.pdf'), file('b', 'reply.pdf'), file('c', 'second-reply.pdf')] });
    if (path === '/api/cases/{caseId}/findings') return ok({ total: findings.length, findings, failedChecks: [] });
    if (path === '/api/cases/{caseId}/corrections') return ok(second);
    throw new Error(path);
  });
});
afterEach(cleanup);

async function section() {
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><EvidenceTab caseId="case-1" /></QueryClientProvider>);
  const panel = within(await screen.findByRole('region', { name: 'Amount checks' }));
  await waitFor(() => expect(panel.queryByText('Loading...')).not.toBeInTheDocument());
  return panel;
}
type Panel = Awaited<ReturnType<typeof section>>;
const fill = (panel: Pick<Panel, 'getByLabelText'>, label: string, value: string) => fireEvent.change(panel.getByLabelText(label), { target: { value } });

describe('a correction of a value', () => {
  it('is sent with the page, the place the reader used and the reason', async () => {
    POST.mockResolvedValue(ok({ correction, checkedAgain: 1, brokeOff: 0 }));
    const panel = await section();
    fireEvent.click(await panel.findByRole('button', { name: 'Correct a value' }));
    expect(panel.getByText(/Read as/)).toHaveTextContent('Rs. 1,23,900.00');
    const save = panel.getByRole('button', { name: 'Save correction and check again' });
    expect(save).toBeDisabled();
    fill(panel, 'What the page says', 'Rs. 1,24,900.00');
    fill(panel, 'Why it has to be corrected', 'I read it so');
    fireEvent.click(save);
    await waitFor(() => expect(POST).toHaveBeenCalledWith('/api/claims/{id}/corrections', expect.objectContaining({
      params: { path: { id: 'c-a' } }, body: { field: 'total', value: 'Rs. 1,24,900.00', place: { page: 1, rect: RECT }, why: 'I read it so', expected: null },
    })));
  });

  it('names the correction it takes the place of, and no exact place on another page', async () => {
    second.corrections = [correction];
    POST.mockResolvedValue({ error: { message: 'This value was corrected in the meantime.' }, response: { status: 409 } });
    const panel = await section();
    fireEvent.click(await panel.findByRole('button', { name: 'Correct a value' }));
    expect(await panel.findByText(/Corrected by Ravi Nair/)).toBeInTheDocument();
    fill(panel, 'What the page says', '5');
    fill(panel, 'On page', '2');
    fill(panel, 'Why it has to be corrected', 'x');
    fireEvent.click(panel.getByRole('button', { name: 'Save correction and check again' }));
    expect(await panel.findByRole('alert')).toHaveTextContent('in the meantime');
    expect(POST.mock.calls[0]![1].body).toMatchObject({ place: { page: 2, rect: null }, expected: 'k1' });
  });

  it('gives a second result beside the one as read, and says first what it rests on', async () => {
    findings = [corrected, asRead];
    const panel = await section();
    const [read, other] = [within(panel.getByRole('region', { name: /as read$/ })), within(panel.getByRole('region', { name: /with the officer's correction$/ }))];
    expect(read.getByText('Supported')).toBeInTheDocument();
    expect(read.queryByText(/rests on what an officer says/)).not.toBeInTheDocument();
    expect(other.getByText('Contradicted')).toBeInTheDocument();
    expect(other.getByText(/rests on what an officer says/)).toHaveTextContent('does not count until then');
    expect(other.getByText(/Does not match what was read on the page/)).toHaveTextContent('Rs. 1,23,900.00');
    expect(panel.queryByText(/error|wrong officer|%|score/i)).not.toBeInTheDocument();
  });

  it('can be taken back by its author only', async () => {
    findings = [corrected, asRead];
    POST.mockResolvedValue(ok({ correction, checkedAgain: 1, brokeOff: 0 }));
    const panel = await section();
    fireEvent.click(await panel.findByRole('button', { name: 'Take back my correction' }));
    fill(panel, 'Why do you take it back?', 'I misread it');
    fireEvent.click(panel.getByRole('button', { name: 'Take back and check again' }));
    await waitFor(() => expect(POST).toHaveBeenCalledWith('/api/corrections/{id}/withdraw', expect.objectContaining({ params: { path: { id: 'k1' } }, body: { reason: 'I misread it' } })));
    cleanup();
    second.askedBy = 'u2';
    expect((await section()).queryByRole('button', { name: 'Take back my correction' })).not.toBeInTheDocument();
  });
});

describe('what waits for a second officer', () => {
  const item = { kind: 'CORRECTION', id: 'k1', by: ravi, at, reason: 'I read it so', mayAnswer: true, correction };

  it('is listed for the case, and answered with a reason', async () => {
    second.waiting = [item];
    POST.mockResolvedValue(ok({ correction }));
    const panel = await section();
    const list = within(await panel.findByRole('region', { name: 'Waiting for a second officer' }));
    expect(list.getByRole('button', { name: 'Refuse' })).toBeDisabled();
    fill(list, 'Reason for your answer', 'The page says 1,23,900');
    fireEvent.click(list.getByRole('button', { name: 'Refuse' }));
    await waitFor(() => expect(POST).toHaveBeenCalledWith('/api/corrections/{id}/second-review', expect.objectContaining({ params: { path: { id: 'k1' } }, body: { answer: 'REFUSED', reason: 'The page says 1,23,900' } })));
  });

  it('cannot be answered by its author', async () => {
    second.waiting = [
      { ...item, mayAnswer: false }, { kind: 'CONTEST', id: 'x1', by: ravi, at, reason: 'My sum', mayAnswer: false, contest },
      { kind: 'DECISION', id: 'd1', by: ravi, at, reason: 'Set aside', mayAnswer: false, decision: { decision: 'DISMISSED', findingId: 'f1', outcome: 'SUPPORTED', withCorrection: false, scope: asRead.scope } },
    ];
    const list = within(await (await section()).findByRole('region', { name: 'Waiting for a second officer' }));
    expect(list.getAllByText(/Nobody answers for themselves/)).toHaveLength(3);
    expect(list.getByText(/dismissed the result/)).toHaveTextContent('Total of invoice KT/204-26');
    expect(list.queryByRole('button', { name: 'Confirm' })).not.toBeInTheDocument();
  });

  it('is said on the decision itself', async () => {
    findings = [{ ...asRead, reviews: [{ id: 'd1', sequence: 1, decision: 'DISMISSED', reason: 'Set aside', reviewer: ravi, createdAt: at, secondOfficer: 'WAITING', answer: null }] }];
    expect(await (await section()).findByText(/Dismissed by Ravi Nair/)).toHaveTextContent('Waiting for a second officer. It does not count until then.');
  });
});

describe('an officer who does not agree', () => {
  async function form(basis: string) {
    const panel = await section();
    fireEvent.click(await panel.findByRole('button', { name: 'I do not agree' }));
    const inside = within(panel.getByRole('form', { name: 'I do not agree' }));
    expect(within(inside.getByLabelText('What is right?')).queryByRole('option', { name: 'The values agree' })).not.toBeInTheDocument();
    fill(inside, 'What is right?', 'CONTRADICTED');
    fill(inside, 'On what basis?', basis);
    fill(inside, 'Your reason', 'My sum');
    return { panel, inside, send: () => fireEvent.click(inside.getByRole('button', { name: 'Check again with this' })) };
  }

  it('gives a basis, and sees the first result, their view and the answer beside each other', async () => {
    POST.mockImplementation(async () => ((findings = [{ ...asRead, contests: [contest] }]), ok({ contest, answeredBefore: false })));
    const { panel, inside, send } = await form('CALCULATION');
    expect(inside.getByRole('button', { name: 'Check again with this' })).toBeDisabled();
    fill(inside, 'Your calculation', '2 + 2 = 5');
    send();
    const views = within(await panel.findByRole('list', { name: 'Views of officers on this result' }));
    expect(POST).toHaveBeenCalledWith('/api/findings/{id}/contests', expect.objectContaining({
      params: { path: { id: 'f1' } }, body: { says: 'CONTRADICTED', reason: 'My sum', basis: { kind: 'CALCULATION', calculation: '2 + 2 = 5' }, expectedContests: 0 },
    }));
    expect(views.getByText('The values agree')).toBeInTheDocument();
    expect(views.getByText('The values do not agree')).toBeInTheDocument();
    expect(views.getByText('The result stands')).toBeInTheDocument();
    expect(views.getByText(/Officer and check do not agree/)).toHaveTextContent('Waiting for a second officer');
    expect(views.getByRole('row', { name: /The calculation of the officer/ })).toHaveTextContent('2 + 2 = 4, not 5');
    expect(panel.getByText('Supported')).toBeInTheDocument();
  });

  it('names another file with its page, or a requirement of the rule', async () => {
    POST.mockResolvedValue({ error: { message: 'This file is the FIR of the case.' }, response: { status: 422 } });
    const { panel, inside, send } = await form('OTHER_FILE');
    expect(within(inside.getByLabelText('File')).getAllByRole('option').map(({ textContent }) => textContent)).toEqual(['Choose a file', 'second-reply.pdf']);
    fill(inside, 'File', 'c');
    fill(inside, 'Page', '1');
    send();
    expect(await panel.findByRole('alert')).toHaveTextContent('This file is the FIR of the case.');
    expect(POST.mock.calls[0]![1].body.basis).toEqual({ kind: 'OTHER_FILE', evidenceFileId: 'c', place: { page: 1 } });
    fill(inside, 'On what basis?', 'RULE_DOES_NOT_FIT');
    fill(inside, 'What does not hold?', 'revision');
    send();
    await waitFor(() => expect(POST.mock.calls[1]![1].body.basis).toEqual({ kind: 'RULE_DOES_NOT_FIT', requirement: 'revision' }));
  });

  it('is told when the check broke off, and that this is no answer', async () => {
    findings = [{ ...asRead, contests: [{ ...contest, recheck: null, checkedAt: null, state: 'BROKE_OFF', secondOfficer: 'NOT_NEEDED', error: 'A stored file is not the one that was received.' }] }];
    const views = within((await section()).getByRole('list', { name: 'Views of officers on this result' }));
    expect(views.getByRole('status')).toHaveTextContent('gave no answer: A stored file is not the one that was received.');
    expect(views.queryByText(/do not agree\./)).not.toBeInTheDocument();
  });

  it('is offered to nobody without the right to review', async () => {
    rights = [];
    const panel = await section();
    expect(panel.queryByRole('button', { name: /I do not agree|Correct a value/ })).not.toBeInTheDocument();
  });
});
