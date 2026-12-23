import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { apiClient } from '@/lib/api/client';
import { istDayKey } from '@/lib/ist';
import type { CaseDay, CaseTimeline, TimelineEvent } from '../types';
import { TimelineExport } from './timeline-export';
import { UnifiedTimeline } from './unified-timeline';

const show = (ui: React.ReactElement) =>
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);

const csv = (row: number | null) => ({ sourceType: 'EVIDENCE', sourceId: 'file-1', sourceTitle: 'calls.csv', recordedAt: '2026-12-20T06:00:00.000Z', row });
const call = (id: string, timestamp: string, title = '+919800000001 to +919800000002', row = 7): TimelineEvent => ({
  id, caseId: 'case-1', type: 'call', title, summary: 'Call, 65 seconds', timestamp, provenance: csv(row),
});
const day = (key: string, counts: Partial<CaseDay>): CaseDay => ({ day: key, call: 0, message: 0, transaction: 0, journal: 0, ...counts });

/** Calls on 9, 10, 12 and 18 July 2012, a transfer, a journal entry and files that were added in December 2026. */
const small: CaseTimeline = {
  events: [
    call('c1', '2012-07-09T04:40:00.000Z'),
    call('c2', '2012-07-10T14:05:00.000Z', '+919800000001 to +919800000003', 12),
    { ...call('c3', '2012-07-10T14:20:00.000Z', '+919800000003 to +919800000001', 13), type: 'message', summary: 'Text message' },
    { id: 't1', caseId: 'case-1', type: 'transaction', title: 'Debit of ₹1,50,000.00', summary: 'A/c ending 9012, UPI, someone@upi', timestamp: '2012-07-11T18:30:00.000Z', dateOnly: true, provenance: { ...csv(3), sourceTitle: 'statement.csv' } },
    call('c4', '2012-07-18T03:00:00.000Z'),
    { id: 'f1', caseId: 'case-1', type: 'evidence_upload', title: 'Evidence added: calls.csv', timestamp: '2026-12-20T06:00:00.000Z', provenance: csv(null) },
    { id: 'j1', caseId: 'case-1', type: 'note', title: 'Asked the bank for the statement', timestamp: '2026-12-21T06:00:00.000Z' },
  ],
  cut: [],
  days: [day('2012-07-09', { call: 1 }), day('2012-07-10', { call: 1, message: 1 }), day('2012-07-12', { transaction: 1 }), day('2012-07-18', { call: 1 }), day('2026-12-21', { journal: 1 })],
  files: { count: 28, first: '2026-12-20T06:00:00.000Z', last: '2026-12-22T06:00:00.000Z' },
};

const get = vi.spyOn(apiClient, 'GET');
const answers = (answer: (query?: { from: string; to: string }) => CaseTimeline) =>
  get.mockImplementation((async (_path: string, init: { params: { query?: { from: string; to: string } } }) => ({ data: { data: answer(init.params.query) }, response: { status: 200 } })) as never);
const rows = () => screen.queryAllByRole('listitem').filter((item) => item.querySelector('time'));

describe('timeline of a case', () => {
  beforeEach(() => {
    get.mockReset();
  });

  it('says what to do when nothing is recorded, and offers to try again when it could not be loaded', async () => {
    answers(() => ({ events: [], cut: [], days: [], files: null }));
    const { unmount } = show(<UnifiedTimeline caseId="case-1" />);
    expect(await screen.findByText('Nothing on the timeline yet')).toBeInTheDocument();
    expect(screen.getByText(/Add a call record or a bank statement under Evidence/)).toBeInTheDocument();
    unmount();

    get.mockResolvedValue({ error: { message: 'You may not read this case.' }, response: { status: 403 } } as never);
    show(<UnifiedTimeline caseId="case-1" />);
    expect(await screen.findByRole('alert')).toHaveTextContent('You may not read this case.');
    answers(() => small);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('heading', { name: 'Timeline' })).toBeInTheDocument();
  });

  it('shows each record with its Indian time and the row of its file, and nothing that is not stored', async () => {
    answers(() => small);
    show(<UnifiedTimeline caseId="case-1" />);
    await screen.findByRole('heading', { name: 'Timeline' });
    const second = rows()[1]!;
    expect(second).toHaveTextContent('19:35');
    expect(second).toHaveTextContent('+919800000001 to +919800000003');
    expect(within(second).getByRole('button', { name: 'calls.csv, row 12' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '10 Jul 2012' })).toBeInTheDocument();
    // A statement that gives only the day does not say midnight.
    expect(rows().find((row) => row.textContent?.includes('Debit'))).toHaveTextContent('No time given');
    for (const word of [/reliab/i, /confidence/i, /verified/i, /ledger/i, /severity/i, /graph focus/i, /locate/i, /subpoena/i, /zoom/i]) {
      expect(screen.queryByText(word)).not.toBeInTheDocument();
    }
  });

  it('puts the time bar over the days of the records and not over the day the files were added', async () => {
    answers(() => small);
    show(<UnifiedTimeline caseId="case-1" />);
    const bars = await screen.findByRole('group', { name: 'Records by day' });
    const columns = within(bars).getAllByRole('button');
    expect(columns).toHaveLength(10); // 9 to 18 July
    expect(columns[1]).toHaveAccessibleName('10 Jul 2012: 1 call, 1 message');
    expect(screen.getByText(/28 files were added from 20 to 22 Dec 2026/)).toBeInTheDocument();
    expect(screen.queryByText('Evidence added: calls.csv')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show them in the list' }));
    expect(screen.getByText('Evidence added: calls.csv')).toBeInTheDocument();
  });

  it('names the days without records, and never the years up to the day of upload', async () => {
    answers(() => small);
    show(<UnifiedTimeline caseId="case-1" />);
    expect(await screen.findByText('13 to 17 Jul 2012 (5 days)')).toBeInTheDocument();
    expect(screen.getByText(/or the files do not cover these days/)).toBeInTheDocument();
    expect(screen.queryByText(/2026 \(/)).not.toBeInTheDocument();
    // Without the transfers the days between two calls are further apart.
    fireEvent.click(screen.getByRole('button', { name: 'Transfers' }));
    expect(screen.getByText('11 to 17 Jul 2012 (7 days)')).toBeInTheDocument();
  });

  it('narrows to a day by its bar, shows its hours, and widens again', async () => {
    answers(() => small);
    show(<UnifiedTimeline caseId="case-1" />);
    fireEvent.click(await screen.findByRole('button', { name: /^10 Jul 2012:/ }));
    expect(rows()).toHaveLength(2);
    expect(screen.getByText('2 events, 10 Jul 2012')).toBeInTheDocument();
    const hours = within(screen.getByRole('group', { name: 'Records by the hour' })).getAllByRole('button');
    expect(hours).toHaveLength(24);
    expect(hours[19]).toHaveAccessibleName('10 Jul 2012, 19:00 to 20:00: 1 call, 1 message');
    fireEvent.click(hours[3]!);
    expect(screen.getByText('No record from 10 Jul 2012, 03:00 to 10 Jul 2012, 04:00.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show all days' }));
    expect(rows()).toHaveLength(6);
  });

  it('takes days from the two date fields and shows what was half an hour around one record', async () => {
    answers(() => small);
    show(<UnifiedTimeline caseId="case-1" />);
    fireEvent.change(await screen.findByLabelText('From'), { target: { value: '2012-07-12' } });
    expect(rows()).toHaveLength(2);
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2012-07-12' } });
    expect(rows()).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Show all days' }));
    fireEvent.click(within(rows()[1]!).getByRole('button', { name: '30 minutes around it' }));
    expect(rows()).toHaveLength(2);
    expect(screen.getByText('2 events, 10 Jul 2012, 19:05 to 10 Jul 2012, 20:05')).toBeInTheDocument();
  });

  it('finds a number in the events', async () => {
    answers(() => small);
    show(<UnifiedTimeline caseId="case-1" />);
    fireEvent.change(await screen.findByLabelText('Find in these events'), { target: { value: '0003' } });
    expect(rows()).toHaveLength(2);
    fireEvent.change(screen.getByLabelText('Find in these events'), { target: { value: 'nobody' } });
    expect(screen.getByText('Nothing here contains "nobody".')).toBeInTheDocument();
  });

  it('says how many of 5,000 calls are listed, and asks the server for the days that are chosen', async () => {
    const at = (i: number) => new Date(Date.parse('2026-10-01T00:00:00.000Z') + i * 15 * 60_000).toISOString();
    const all = Array.from({ length: 5000 }, (_, i) => call(`c${i}`, at(i), `+9198${String(i).padStart(8, '0')} to +919800000002`, i + 2));
    const days = new Map<string, CaseDay>();
    for (const event of all) {
      const key = istDayKey(event.timestamp);
      days.set(key, { ...(days.get(key) ?? day(key, {})), call: (days.get(key)?.call ?? 0) + 1 });
    }
    answers((query) => {
      const inside = all.filter((event) => !query || (event.timestamp >= query.from && event.timestamp < query.to));
      const events = inside.slice(-500);
      const cut = inside.length > 500 ? [{ kind: 'call' as const, shown: 500, total: inside.length, from: events[0]!.timestamp }] : [];
      return query ? { events, cut } : { events, cut, days: [...days.values()], files: null };
    });
    show(<UnifiedTimeline caseId="case-1" />);
    expect(await screen.findByText(/Only the newest 500 of 5,000 calls and messages are listed/)).toBeInTheDocument();
    expect(rows()).toHaveLength(100);
    fireEvent.click(screen.getByRole('button', { name: 'Show 100 more' }));
    expect(rows()).toHaveLength(200);

    // The first day is not among the newest 500, and its bar still knows how many there are.
    fireEvent.click(screen.getByRole('button', { name: '1 Oct 2026: 74 calls' }));
    await waitFor(() => expect(screen.getByText('74 events, 1 Oct 2026')).toBeInTheDocument());
    expect(get.mock.calls.at(-1)![1]).toMatchObject({ params: { query: { from: '2026-09-30T18:30:00.000Z', to: '2026-10-01T18:30:00.000Z' } } });
    expect(screen.queryByText(/Only the newest/)).not.toBeInTheDocument();
    expect(rows()).toHaveLength(74);
  });
});

describe('export from the timeline', () => {
  const answer = (result: unknown) => vi.spyOn(apiClient, 'POST').mockResolvedValue(result as never);
  const press = () => fireEvent.click(screen.getByRole('button', { name: /Export signed case package/i }));

  it('offers the download only after the server says the package is complete', async () => {
    answer({ data: { success: true, data: { id: 'exp-1', status: 'COMPLETED' } } });
    show(<TimelineExport caseId="CASE-001" />);
    press();
    expect(await screen.findByRole('link', { name: /Download package/i })).toHaveAttribute('href', '/api/cases/CASE-001/export/exp-1/download');
  });

  it('says that a second officer has to approve it, and where', async () => {
    answer({ data: { success: true, data: { id: 'exp-1', status: 'AWAITING_APPROVAL' } } });
    show(<TimelineExport caseId="CASE-001" />);
    press();
    expect(await screen.findByRole('status')).toHaveTextContent('Sent for approval. A second officer has to approve it under Export on this case');
    expect(screen.queryByRole('link', { name: /Download package/i })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Export signed case package/i })).toBeDisabled();
  });

  it.each([
    ['refused', { error: { message: 'Object store unavailable' } }],
    ['left unfinished', { data: { success: true, data: { id: 'exp-1', status: 'PENDING' } } }],
  ])('never reports success when the export is %s', async (_name, result) => {
    answer(result);
    show(<TimelineExport caseId="CASE-001" />);
    press();
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Download package/i })).not.toBeInTheDocument();
  });
});
