import React from 'react';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MoneyWorkspace } from '@/features/money/components/money-workspace';
import { signInWords, transferQuery } from '@/features/money/lib/words';
import { goTo } from '../../helpers/address';

const { GET, POST } = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ apiClient: { GET, POST } }));
vi.mock('next/navigation', () => import('../../helpers/address'));

const ok = (data: unknown) => ({ data: { success: true, data }, response: { status: 200 } });
const refused = (message: string) => ({ error: { message }, response: { status: 403 } });
const file = (row: number) => ({ evidenceId: 'file-1', fileName: 'statement.csv', row });
const account = (id: string, label: string, more: object = {}) => ({
  id, label, bank: 'Sample Bank', transfers: 9, moneyIn: 150000, moneyOut: 4800.5, firstAt: '2026-04-14T18:30:00Z', lastAt: '2026-04-20T09:15:00Z', protected: false, ...more,
});
const A = account('a1', '111122223333');
const B = account('a2', '444455556666', { bank: null, transfers: 2 });
const hop = (id: string, from: string, to: string, occurredAt = '2026-04-15T09:15:00Z') => ({ depth: 1, transactionId: id, fromAccountId: from, toAccountId: to, amount: 125000, occurredAt, source: file(14) });
const transfer = (i: number, more: object = {}) => ({
  id: `t${i}`, at: '2026-04-15T09:15:00.000Z', hasTime: true, from: { id: 'a1', label: A.label, bank: 'Sample Bank' }, to: null, otherParty: 'Sample Stores', amount: 1500, currency: 'INR', mode: 'UPI', narration: 'rent', reference: null, source: file(i + 1), ...more,
});

/** What the server answers, by the last part of the path. */
let replies: Record<string, unknown>;
const asked = (name: string) => [...GET.mock.calls, ...POST.mock.calls].filter(([path]) => String(path).endsWith(`/${name}`)).map(([, init]) => init);

beforeEach(() => {
  replies = {
    cases: ok({ total: 1, data: [{ id: 'c1', firNumber: '12', firYear: 2026 }] }),
    permissions: ok([{ resource: 'money', action: 'read' }, { resource: 'case', action: 'export' }]),
    accounts: ok({ rows: [A, B], truncated: false }),
    'upi-graph': ok({ nodes: [{ id: 'a1', type: 'ACCOUNT', label: A.label }, { id: 'a2', type: 'ACCOUNT', label: B.label }], edges: [] }),
    'mule-score': ok({ score: 35, riskBand: 'MEDIUM', firedRules: [{ rule: 'NIGHT_ACTIVITY', value: 0.8, threshold: 0.5, weight: 35 }] }),
    trail: ok({ trails: [{ destinationAccountId: 'a2', totalAmount: 125000, hops: [hop('t1', 'a1', 'a2')] }], truncated: false, steps: 4 }),
    transfers: ok({ rows: Array.from({ length: 50 }, (_, i) => transfer(i + 1)), total: 1000, page: 1, pageSize: 50 }),
  };
  const answer = async (path: string) => replies[path.split('/').pop()!];
  GET.mockReset().mockImplementation(answer);
  POST.mockReset().mockImplementation(answer);
  goTo('/money');
});

const show = (address = '/money?caseId=c1') => {
  goTo(address);
  return render(<QueryClientProvider client={new QueryClient()}><MoneyWorkspace /></QueryClientProvider>);
};
const rowsOf = (table: HTMLElement) => within(table).getAllByRole('row').slice(1).map((row) => within(row).getAllByRole('cell').map((cell) => cell.textContent));

describe('money trail of a case', () => {
  it('asks nothing until a case is chosen, and keeps the choice in the address', async () => {
    show('/money');
    await screen.findByRole('option', { name: /12/ });
    expect(asked('accounts')).toEqual([]);
    fireEvent.change(screen.getByRole('combobox', { name: 'Case' }), { target: { value: 'c1' } });
    expect(await screen.findByRole('region', { name: `Account ${A.label}` })).toBeInTheDocument();
    expect(window.location.search).toBe('?caseId=c1');
  });

  it('opens at the account that the address names', async () => {
    show('/money?caseId=c1&account=a2');
    expect(await screen.findByRole('region', { name: `Account ${B.label}` })).toBeInTheDocument();
    expect(asked('trail')[0].body).toEqual({ fromAccountId: 'a2', maxDepth: 4 });
  });

  it('lists every account with what came in and what went out, and finds one', async () => {
    show();
    const table = await screen.findByRole('table', { name: 'Accounts' });
    expect(rowsOf(table)[0]).toEqual([`${A.label}Sample Bank`, '₹1,50,000', '₹4,800.50']);
    fireEvent.change(screen.getByRole('searchbox', { name: 'Find an account' }), { target: { value: '4444' } });
    fireEvent.click(within(screen.getByRole('table', { name: 'Accounts' })).getByRole('button', { name: B.label }));
    expect(await screen.findByRole('region', { name: `Account ${B.label}` })).toBeInTheDocument();
    expect(window.location.search).toBe('?caseId=c1&account=a2');
  });

  it('says what a sign is about and gives no score', async () => {
    show();
    const signs = await screen.findByRole('region', { name: 'Signs to check' });
    expect(await within(signs).findByText('Of the transfers with a known time, 80 of 100 were made between 22:00 and 06:00 Indian time. Noted from 50 of 100.')).toBeInTheDocument();
    expect(signs).toHaveTextContent('Each sign can have an innocent reason');
    expect(document.body).not.toHaveTextContent(/score|medium risk|passes money on|mule/i);
  });

  it('follows the money, each step with its file and row, and a day without a time as a day', async () => {
    replies.trail = ok({ trails: [{ destinationAccountId: 'a2', totalAmount: 1, hops: [hop('t1', 'a1', 'a2'), hop('t2', 'a2', 'a9', '2026-04-15T18:30:00Z')] }], truncated: false, steps: 4 });
    show();
    const ways = await screen.findByRole('region', { name: 'Where the money went' });
    const steps = await within(ways).findAllByText(/^₹1,25,000$/);
    expect(steps[0]!.closest('li')).toHaveTextContent(`${A.label}${B.label}₹1,25,00015 Apr 2026, 14:45statement.csv, row 14`);
    expect(steps[1]!.closest('li')).toHaveTextContent('An account not named here₹1,25,00016 Apr 2026statement.csv, row 14');
  });

  it('says how many ways were left out, and draws them a few at a time', async () => {
    replies.trail = ok({ trails: Array.from({ length: 1000 }, (_, i) => ({ destinationAccountId: 'a2', totalAmount: 1, hops: [hop(`t${i}`, 'a1', 'a2')] })), truncated: true, steps: 8 });
    show();
    const ways = await screen.findByRole('region', { name: 'Where the money went' });
    expect(await within(ways).findByText(/There are more ways than were looked at. These are the 1,000 shortest./)).toBeInTheDocument();
    expect(within(ways).getAllByRole('button', { name: 'statement.csv, row 14' })).toHaveLength(20);
    fireEvent.click(within(ways).getByRole('button', { name: 'Show 20 more' }));
    expect(within(ways).getAllByRole('button', { name: 'statement.csv, row 14' })).toHaveLength(40);
    fireEvent.change(within(ways).getByRole('combobox', { name: 'Follow up to' }), { target: { value: '8' } });
    await waitFor(() => expect(asked('trail').at(-1).body).toEqual({ fromAccountId: 'a1', maxDepth: 8 }));
  });

  it('never offers the account of a protected person', async () => {
    replies.accounts = ok({ rows: [account('protected-1', 'Protected account', { protected: true, bank: null }), B], truncated: true });
    show();
    expect(await screen.findByRole('region', { name: `Account ${B.label}` })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Protected account' })).not.toBeInTheDocument();
    expect(screen.getByText(/Only the 2 busiest accounts are here/)).toBeInTheDocument();
    expect(asked('trail')).toHaveLength(1);
  });

  it('draws each handle joined to its account, and the money between accounts', async () => {
    replies['upi-graph'] = ok({
      nodes: [{ id: 'a1', type: 'ACCOUNT', label: A.label }, { id: 'a2', type: 'ACCOUNT', label: B.label }, { id: 'v1', type: 'VPA', label: 'sample@bank' }],
      edges: [{ source: 'a1', target: 'v1', type: 'HAS_VPA' }, { source: 'a1', target: 'a2', type: 'TRANSACTED', amount: 150000, count: 1 }],
    });
    show('/money?caseId=c1&account=a2');
    const drawing = await screen.findByRole('group', { name: 'UPI handles and the accounts they are linked to' });
    expect(drawing).toHaveTextContent(`Account ${A.label} has the handle sample@bank`);
    expect(drawing).toHaveTextContent(`${A.label} paid ${B.label} ₹1,50,000`);
    fireEvent.click(screen.getByRole('button', { name: `Follow account ${A.label}` }));
    expect(await screen.findByText('UPI handles: sample@bank')).toBeInTheDocument();
  });

  it('says so when no handle is recorded', async () => {
    show();
    expect(await screen.findByText('No UPI handle is recorded for the accounts in this case.')).toBeInTheDocument();
  });

  it('shows why a watch list was refused and whom to ask, and has no button for a role that may not', async () => {
    replies['watch-list'] = refused('No active warrant for BULK_FINANCIAL_ACCESS on case c1. Reason: not granted');
    const { unmount } = show();
    fireEvent.click(await screen.findByRole('button', { name: 'Export watch list' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('needs a warrant for financial records, and none is recorded in your name on this case.');
    expect(document.body).not.toHaveTextContent('BULK_FINANCIAL_ACCESS');
    unmount();
    replies.permissions = ok([{ resource: 'money', action: 'read' }]);
    show();
    await screen.findByRole('region', { name: `Account ${A.label}` });
    await waitFor(() => expect(asked('permissions').length).toBeGreaterThan(1));
    expect(screen.queryByRole('button', { name: 'Export watch list' })).not.toBeInTheDocument();
  });

  it('says so when the case has no transfers, and shows a refusal as a refusal', async () => {
    replies.accounts = ok({ rows: [], truncated: false });
    const { unmount } = show();
    expect(await screen.findByText('This case has no bank transfers yet')).toBeInTheDocument();
    unmount();
    replies.accounts = refused('You are not assigned to this case.');
    show();
    expect(await screen.findByRole('alert')).toHaveTextContent('You are not assigned to this case.');
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });
});

describe('the list of transfers', () => {
  it('gives each line with its file and row, and shows no time where the statement gives none', async () => {
    replies.transfers = ok({ rows: [transfer(1), transfer(2, { at: '2026-04-14T18:30:00.000Z', hasTime: false, mode: 'ATM', from: null, to: { id: 'a2', label: B.label, bank: null }, otherParty: null })], total: 2, page: 1, pageSize: 50 });
    show('/money?caseId=c1&tab=transfers');
    const table = await screen.findByRole('table', { name: 'Transfers' });
    expect(rowsOf(table)).toEqual([
      ['15 Apr 2026, 14:45', `${A.label}Sample Bank`, 'Sample Stores', '₹1,500', 'UPI', 'rent', 'statement.csv, row 2'],
      ['15 Apr 2026', 'Not in the statement', B.label, '₹1,500', 'Cash machine', 'rent', 'statement.csv, row 3'],
    ]);
  });

  it('shows 1,000 transfers a page at a time and says how many there are', async () => {
    show('/money?caseId=c1&tab=transfers');
    expect(await screen.findByText('1 to 50 of 1,000 transfers')).toBeInTheDocument();
    expect(asked('transfers')[0].params.query).toEqual({ page: '1', pageSize: '50' });
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    await waitFor(() => expect(asked('transfers').at(-1).params.query.page).toBe('2'));
    expect(window.location.search).toContain('page=2');
  });

  it('filters and sorts through the address, from the first page', async () => {
    show('/money?caseId=c1&tab=transfers&page=3');
    await screen.findByRole('table', { name: 'Transfers' });
    fireEvent.change(screen.getByRole('combobox', { name: 'Account' }), { target: { value: 'a1' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'Way' }), { target: { value: 'out' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'Order' }), { target: { value: 'largest' } });
    fireEvent.change(screen.getByLabelText('From ₹'), { target: { value: '5000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Show' }));
    await waitFor(() => expect(asked('transfers').at(-1).params.query).toEqual({ accountId: 'a1', way: 'out', min: '5000', sort: 'amount', order: 'desc', page: '1', pageSize: '50' }));
    expect(window.location.search).toBe('?caseId=c1&tab=transfers&of=a1&way=out&min=5000&sort=largest');
  });

  it('refuses a choice that cannot be right before it asks the server', async () => {
    show('/money?caseId=c1&tab=transfers');
    await screen.findByRole('table', { name: 'Transfers' });
    fireEvent.change(screen.getByLabelText('From day'), { target: { value: '2026-04-20' } });
    fireEvent.change(screen.getByLabelText('To day'), { target: { value: '2026-04-10' } });
    fireEvent.click(screen.getByRole('button', { name: 'Show' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('The last day is before the first.');
    expect(asked('transfers')).toHaveLength(1);
  });

  it('downloads what is chosen, and says so when that is refused', async () => {
    replies.download = refused('Your role cannot read this money trail.');
    show('/money?caseId=c1&tab=transfers&mode=UPI');
    await screen.findByRole('table', { name: 'Transfers' });
    fireEvent.click(screen.getByRole('button', { name: 'Download as CSV' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Your role cannot read this money trail.');
    expect(asked('download')[0]).toMatchObject({ params: { path: { id: 'c1' }, query: { mode: 'UPI' } }, parseAs: 'blob' });
  });

  it('takes whole days in India', () => {
    const chosen: Record<string, string> = { from: '2026-04-15', to: '2026-04-15', with: 'a2' };
    expect(transferQuery((key) => chosen[key] ?? '')).toEqual({ from: '2026-04-14T18:30:00.000Z', to: '2026-04-15T18:30:00.000Z' });
  });
});

describe('signs in words', () => {
  it.each([
    ['HIGH_FAN_IN', 12, 5, '12 different accounts paid into it. Noted above 5.'],
    ['STRUCTURING', 1, 3, '1 amount lies just below the limit at which a bank has to report.'],
    ['DORMANT_TO_ACTIVE', 120.4, 90, 'It was quiet for 120 days and then in use again. Noted above 90 days.'],
    ['SHARED_VPA', 2, 0, 'Its UPI handle is also recorded for 2 other accounts.'],
    ['A_NEW_RULE', 2.345, 1, 'A new rule: 2.35 (limit 1).'],
  ])('%s', (rule, value, threshold, words) => expect(signInWords({ rule, value, threshold })).toBe(words));
});
