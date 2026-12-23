import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EvidenceTab } from '@/features/cases/components/tabs/evidence-tab';

const { GET, POST } = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ apiClient: { GET, POST } }));

const ok = (data: unknown) => ({ data: { success: true, data }, response: { status: 200 } });
const file = (id: string, originalFileName: string) => ({ id, originalFileName, detectedMimeType: 'application/pdf', processingStatus: 'COMPLETED', uploadedAt: '2026-12-16T04:00:00Z' });
const run = { id: 'r', replaced: false, finishedAt: '2026-12-22T06:30:00Z', startedById: 'u1' };
const claim = (kind: string, evidenceFileId: string, page: number, rawValue: string) => ({
  id: `c-${evidenceFileId}`, kind, scope: {}, normalizedValue: '1', unit: 'INR', run,
  observations: [
    { id: `n-${evidenceFileId}`, kind: 'invoice_number', rawValue: 'R17', evidenceFileId, locator: { kind: 'page', page: 1 } },
    { id: `o-${evidenceFileId}`, kind, rawValue, evidenceFileId, locator: { kind: 'page', page } },
  ],
});
const money = (label: string, text: string) => ({ label, text, minor: '1', currency: 'INR' });

const contradicted = {
  id: 'f1', caseId: 'case-1', ruleId: 'FIN-INVOICE-TOTAL', outcome: 'CONTRADICTED', run, sourcesReplaced: false, sourceFamilyCount: 2, reviews: [] as unknown[],
  basis: 'AS_READ', corrections: [] as unknown[], correctionState: null, decisionInForce: null as number | null, contests: [] as unknown[], requirements: [] as unknown[],
  conflicts: [] as unknown[],
  nextStep: 'Open each place and check the value on the page yourself.',
  scope: { checked: 'invoice_total', invoiceId: 'R17', revision: '2', issuer: 'Delta Paper Works' },
  detail: {
    rule: { id: 'FIN-INVOICE-TOTAL', version: '1' }, rounding: 'EXACT', reasons: [],
    arithmetic: {
      amounts: [money('Total of the invoice', 'INR 85,000.00'), money('Total confirmed by the supplier', 'INR 25,000.00')],
      operation: 'INR 85,000.00 - INR 25,000.00 = INR 60,000.00', difference: { text: 'INR 60,000.00' },
    },
    authority: { state: 'AUTHENTICATED', method: 'test-double-not-a-real-check', recordedBy: 'Test Officer', recordedAt: '2026-12-22T06:00:00Z' },
  },
  sources: [
    { role: 'CONTEXT', claim: { ...claim('source_authority', 'reply', 1, 'Called the supplier'), observations: [{ id: 'a', kind: 'source_authority', rawValue: 'Called the supplier', evidenceFileId: 'reply', locator: null }] } },
    { role: 'CONTRADICTS', claim: claim('supplier_confirmed_total', 'reply', 1, 'INR 25,000.00') },
    { role: 'SUBJECT', claim: claim('invoice_total', 'invoice', 4, 'Rs. 85,000/-') },
  ],
};
let page: { findings: unknown[]; failedChecks: unknown[]; total?: number };
let rights: unknown[];
let items: unknown[];

beforeEach(() => {
  page = { findings: [contradicted], failedChecks: [] };
  rights = [];
  items = [file('invoice', 'march.pdf'), file('reply', 'letter.pdf')];
  GET.mockReset();
  POST.mockReset();
  GET.mockImplementation(async (path: string) => {
    if (path === '/api/me/permissions') return ok(rights);
    if (path === '/api/evidence/cases/{caseId}') return ok({ items });
    if (path === '/api/cases/{caseId}/findings') return ok({ total: page.findings.length, ...page });
    if (path === '/api/cases/{caseId}/corrections') return ok({ corrections: [], waiting: [], askedBy: 'u1' });
    if (path === '/api/evidence/{id}') return ok({ evidence: { ...file('invoice', 'march.pdf'), sha256Hash: '', sizeBytes: '9' }, entities: [] });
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
  const panel = within(await screen.findByRole('region', { name: 'Amount checks' }));
  await waitFor(() => expect(panel.queryByText('Loading...')).not.toBeInTheDocument());
  return panel;
}

describe('amount checks of a case', () => {
  it('show the outcome, both sums as written, the calculation, the rule and who vouches for the reply', async () => {
    const panel = await section();
    expect(panel.getByText('Contradicted')).toBeInTheDocument();
    expect(panel.getByText('Total of invoice R17, revision 2, Delta Paper Works')).toBeInTheDocument();
    expect(panel.getByText('INR 85,000.00 - INR 25,000.00 = INR 60,000.00')).toBeInTheDocument();
    expect(panel.getByText(/Rs\. 85,000\/-/)).toBeInTheDocument();
    expect(panel.getByText(/FIN-INVOICE-TOTAL, version 1/)).toBeInTheDocument();
    expect(panel.getByText(/Test Officer/)).toHaveTextContent('Called the supplier');
    expect(panel.getByText(/Test Officer/)).toHaveTextContent('stand-in for tests, not a real check');
    expect(GET).toHaveBeenCalledWith('/api/cases/{caseId}/findings', expect.objectContaining({
      params: { path: { caseId: 'case-1' }, query: { method: 'exact-amounts', pageSize: 100 } },
    }));
  });

  it('open the page of each source', async () => {
    const panel = await section();
    expect(panel.getByRole('button', { name: 'Open page 1 of letter.pdf' })).toBeInTheDocument();
    fireEvent.click(panel.getByRole('button', { name: 'Open page 4 of march.pdf' }));
    expect(await screen.findByRole('button', { name: 'View page 4' })).toBeInTheDocument();
  });

  it('give every reason where nothing is decided, and offer no page that is not known', async () => {
    const lost = claim('supplier_confirmed_total', 'reply', 1, 'x');
    page.findings = [{
      ...contradicted, outcome: 'INCONCLUSIVE', sourcesReplaced: true,
      detail: { ...contradicted.detail, authority: null, arithmetic: null, reasons: [{ code: 'REVISION_UNKNOWN', text: 'The other file: the revision was not found in it.' }, { code: 'X', text: 'A second reason.' }] },
      sources: [{ role: 'CONTEXT', claim: { ...lost, observations: [{ ...lost.observations[0], rawValue: null, locator: null }] } }],
    }];
    const panel = await section();
    expect(panel.getByText('Inconclusive')).toBeInTheDocument();
    expect(panel.getByText(/the revision was not found in it/)).toBeInTheDocument();
    expect(panel.getByText('A second reason.')).toBeInTheDocument();
    expect(panel.getByText(/has changed since/)).toBeInTheDocument();
    expect(panel.getByRole('button', { name: 'Open letter.pdf' })).toBeInTheDocument();
    expect(panel.queryByRole('button', { name: /Open page/ })).not.toBeInTheDocument();
  });

  it('name the rows of a statement and those counted once', async () => {
    const row = (kind: string, at: number, rawValue: string) => ({ ...claim(kind, 'reply', 1, rawValue), observations: [{ id: kind, kind: kind === 'closing_balance' ? kind : 'statement_entries', rawValue, evidenceFileId: 'reply', locator: { kind: 'row', row: at } }] });
    page.findings = [{
      ...contradicted, ruleId: 'FIN-STATEMENT-BALANCE', outcome: 'SUPPORTED', scope: { checked: 'closing_balance', account: 'TEST0001' },
      detail: {
        rule: { id: 'FIN-STATEMENT-BALANCE', version: '1' }, rounding: 'EXACT', reasons: [], counted: 4, balanceJumps: [{ evidenceFileId: 'reply', row: 12 }],
        repeated: [{ evidenceFileId: 'reply', row: 8, sameAs: { evidenceFileId: 'invoice', row: 9 } }],
        arithmetic: { amounts: [money('Opening balance', 'INR 1,000.00')], operation: 'INR 1,000.00 + INR 500.00 - INR 600.00 = INR 900.00', stated: money('Closing balance', 'INR 900.00'), difference: money('Closing balance less this sum', 'INR 0.00') },
      },
      sources: [{ role: 'SUBJECT', claim: row('closing_balance', 5, '900.00') }, { role: 'SUPPORTS', claim: row('opening_balance_and_entries', 7, 'rows 7 to 10') }],
    }];
    const panel = await section();
    expect(panel.getByText('Closing balance of account TEST0001')).toBeInTheDocument();
    expect(panel.getByText(/Closing balance: INR 900\.00/)).toBeInTheDocument();
    expect(panel.getByRole('button', { name: 'Open letter.pdf, row 5' })).toBeInTheDocument();
    expect(panel.getByText(/Row 8 of letter\.pdf is row 9 of march\.pdf/)).toBeInTheDocument();
    expect(panel.getByText(/running balance does not follow/)).toHaveTextContent('row 12 of letter.pdf');
  });

  it('keep a check that broke off apart from the results', async () => {
    page = { findings: [], failedChecks: [{ id: 'e1', topic: 't', method: 'exact-amounts', methodVersion: '1', error: 'A file could not be read from the store.', finishedAt: '2026-12-22T06:30:00Z' }] };
    const panel = await section();
    expect(panel.getByText(/A comparison broke off/)).toHaveTextContent('A file could not be read from the store.');
    expect(panel.queryByText('No amounts have been compared in this case.')).not.toBeInTheDocument();
  });

  it('say what does not agree and what to do next, without a score', async () => {
    page.findings = [{ ...contradicted, conflicts: [{ what: 'Sum', values: [{ evidenceFileId: 'invoice', text: 'Rs. 85,000/-', locator: { kind: 'page', page: 4 } }, { evidenceFileId: 'reply', text: 'INR 25,000.00', locator: { kind: 'page', page: 1 } }] }] }];
    const panel = await section();
    const conflicts = within(panel.getByRole('list', { name: 'Values that do not agree' }));
    expect(conflicts.getByText(/Sum/)).toHaveTextContent('Rs. 85,000/- (march.pdf, page 4)');
    expect(conflicts.getByText(/Sum/)).toHaveTextContent('INR 25,000.00 (letter.pdf, page 1)');
    expect(panel.getByText(/Next step/)).toHaveTextContent('Open each place and check the value on the page yourself.');
    expect(panel.queryByText(/%|score|guilt|genuine/i)).not.toBeInTheDocument();
  });

  it('say so when there are none, and when they cannot be loaded', async () => {
    page = { findings: [], failedChecks: [] };
    expect((await section()).getByText('No amounts have been compared in this case.')).toBeInTheDocument();
    cleanup();
    GET.mockImplementation(async (path: string) => (path === '/api/evidence/cases/{caseId}' ? ok({ items: [] }) : { error: { message: 'down' }, response: { status: 500 } }));
    expect((await section()).getByText(/could not be loaded/)).toBeInTheDocument();
  });
});

const MAY_WRITE = [{ resource: 'case', action: 'update' }, { resource: 'case', action: 'startCheck' }];
const review = (decision: string, reason: string, sequence = 1) => ({ sequence, decision, reason, reviewer: { id: 'u1', name: 'Ravi Nair' }, createdAt: '2026-12-22T07:00:00Z', id: `d${sequence}`, secondOfficer: 'NOT_NEEDED', answer: null });
const refused = (status: number, message: string) => ({ error: { message }, response: { status } });

describe('the decision on a result', () => {
  it('is sent with a reason and the number of decisions that were read, and leaves the outcome', async () => {
    rights = MAY_WRITE;
    POST.mockImplementation(async () => ((page.findings = [{ ...contradicted, reviews: [review('ACCEPTED', 'Read both pages')] }]), ok({ id: 'x', sequence: 1 })));
    const panel = await section();
    expect(panel.getByText('No officer has decided on this result yet.')).toBeInTheDocument();
    fireEvent.click(await panel.findByRole('button', { name: 'Decide on this result' }));
    expect(panel.getByRole('button', { name: 'Accept result' })).toBeDisabled();
    fireEvent.change(panel.getByLabelText('Reason for your decision'), { target: { value: ' Read both pages ' } });
    fireEvent.click(panel.getByRole('button', { name: 'Accept result' }));
    expect(await panel.findByText(/Accepted by Ravi Nair/)).toHaveTextContent('Read both pages');
    expect(POST).toHaveBeenCalledWith('/api/findings/{id}/reviews', expect.objectContaining({
      params: { path: { id: 'f1' } }, body: { decision: 'ACCEPTED', reason: 'Read both pages', expectedReviews: 0 },
    }));
    expect(panel.getByText('Contradicted')).toBeInTheDocument();
    expect(panel.queryByLabelText('Reason for your decision')).not.toBeInTheDocument();
  });

  it('shows what another officer decided in the meantime, and keeps the reason that was typed', async () => {
    rights = MAY_WRITE;
    POST.mockImplementation(async () => ((page.findings = [{ ...contradicted, reviews: [review('DISMISSED', 'Other invoice')] }]), refused(409, 'Another decision was recorded in the meantime. Read it before you decide.')));
    const panel = await section();
    fireEvent.click(await panel.findByRole('button', { name: 'Decide on this result' }));
    fireEvent.change(panel.getByLabelText('Reason for your decision'), { target: { value: 'Mine' } });
    fireEvent.click(panel.getByRole('button', { name: 'Dismiss result' }));
    expect(await panel.findByRole('alert')).toHaveTextContent('Another decision was recorded in the meantime');
    expect(await panel.findByText(/Dismissed by Ravi Nair/)).toHaveTextContent('Other invoice');
    expect(panel.getByLabelText('Reason for your decision')).toHaveValue('Mine');
    POST.mockResolvedValue(ok({ id: 'y', sequence: 2 }));
    fireEvent.click(panel.getByRole('button', { name: 'Accept result' }));
    await waitFor(() => expect(POST).toHaveBeenLastCalledWith('/api/findings/{id}/reviews', expect.objectContaining({ body: { decision: 'ACCEPTED', reason: 'Mine', expectedReviews: 1 } })));
  });

  it('keeps earlier decisions readable, and is only shown to those who may not decide', async () => {
    page.findings = [{ ...contradicted, decisionInForce: 2, reviews: [review('ACCEPTED', 'First view'), review('DISMISSED', 'Paid in part', 2)] }];
    const panel = await section();
    const decisions = within(panel.getByRole('list', { name: 'Decisions of officers' })).getAllByRole('listitem');
    expect(decisions.map((entry) => entry.textContent)).toEqual([expect.stringContaining('First view'), expect.stringContaining('Paid in part')]);
    expect(decisions[1]).toHaveTextContent('counts now');
    expect(panel.queryByRole('button', { name: /decide/i })).not.toBeInTheDocument();
    expect(panel.queryByRole('button', { name: 'Compare two files' })).not.toBeInTheDocument();
  });
});

describe('a new comparison', () => {
  async function form() {
    rights = MAY_WRITE;
    const panel = await section();
    fireEvent.click(await panel.findByRole('button', { name: 'Compare two files' }));
    return panel;
  }
  const choose = (panel: Awaited<ReturnType<typeof section>>, label: string, value: string) => fireEvent.change(panel.getByLabelText(label), { target: { value } });

  it('offers only PDF files that are open and read', async () => {
    items = [...items, { ...file('locked', 'locked.pdf'), locked: true }, { ...file('sheet', 'calls.csv'), detectedMimeType: 'text/csv' }, { ...file('reading', 'new.pdf'), processingStatus: 'PROCESSING' }];
    const panel = await form();
    expect(within(panel.getByLabelText('Invoice')).getAllByRole('option').map((option) => option.textContent)).toEqual(['Choose a file', 'march.pdf', 'letter.pdf']);
  });

  it('sends the two files and names no result', async () => {
    POST.mockResolvedValue({ data: { success: true, message: 'Comparison made', data: contradicted }, response: { status: 201 } });
    const panel = await form();
    expect(panel.getByRole('button', { name: 'Compare' })).toBeDisabled();
    choose(panel, 'Invoice', 'invoice');
    expect(within(panel.getByLabelText('Reply or other paper')).queryByRole('option', { name: 'march.pdf' })).not.toBeInTheDocument();
    choose(panel, 'Reply or other paper', 'reply');
    fireEvent.click(panel.getByRole('button', { name: 'Compare' }));
    expect(await panel.findByText(/Comparison made/)).toBeInTheDocument();
    expect(POST).toHaveBeenCalledTimes(1);
    expect(POST).toHaveBeenCalledWith('/api/cases/{caseId}/financial-comparisons', expect.objectContaining({
      params: { path: { caseId: 'case-1' } }, body: { check: 'INVOICE_TOTAL', invoiceFileId: 'invoice', sourceFileId: 'reply' },
    }));
    expect(GET.mock.calls.filter(([path]) => path === '/api/cases/{caseId}/findings').length).toBeGreaterThan(1);
  });

  it('records the origin first, as the word of the officer, and not twice when the comparison fails', async () => {
    POST.mockImplementation(async (path: string) => (path.endsWith('/authority') ? ok({ claimId: 'c' }) : refused(409, 'This file has not been read completely yet.')));
    const panel = await form();
    choose(panel, 'Invoice', 'invoice');
    choose(panel, 'Reply or other paper', 'reply');
    expect(panel.getByText(/your own statement/)).toHaveTextContent('A signature in the file');
    choose(panel, 'Where does this paper come from?', 'AUTHENTICATED');
    expect(panel.getByRole('button', { name: 'Compare' })).toBeDisabled();
    choose(panel, 'How did you find out?', 'Called the number in the trade register');
    fireEvent.click(panel.getByRole('button', { name: 'Compare' }));
    expect(await panel.findByRole('alert')).toHaveTextContent('This file has not been read completely yet.');
    expect(POST.mock.calls[0]).toEqual(['/api/cases/{caseId}/evidence/{evidenceFileId}/authority', expect.objectContaining({
      params: { path: { caseId: 'case-1', evidenceFileId: 'reply' } }, body: { state: 'AUTHENTICATED', how: 'Called the number in the trade register' },
    })]);
    fireEvent.click(panel.getByRole('button', { name: 'Compare' }));
    await waitFor(() => expect(POST).toHaveBeenCalledTimes(3));
    expect(POST.mock.calls.filter(([path]) => path.endsWith('/authority'))).toHaveLength(1);
  });

  it('says so when there are not two files to compare', async () => {
    items = [file('invoice', 'march.pdf')];
    expect((await form()).getByText(/at least two PDF files/)).toBeInTheDocument();
  });
});
