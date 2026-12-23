import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OutsideChanges } from '@/features/security/components/outside/outside-changes';
import { RecordingStateCard } from '@/features/security/components/outside/recording-state';
import * as api from '@/features/security/api/outside-changes';

vi.mock('@/features/security/api/outside-changes', () => ({ fetchChanges: vi.fn(), fetchChange: vi.fn(), fetchRecording: vi.fn(), noteLook: vi.fn() }));

const summary: api.OutsideSummary = {
  id: 'o1', kind: 'FILE', state: 'OPEN', about: 'e1', evidenceFileId: 'e1', caseId: 'c1', windowFrom: '2026-12-22T04:30:00.000Z', windowTo: '2026-12-22T04:40:00.000Z', createdAt: '2026-12-22T04:40:00.000Z',
  found: {
    check: 'MISMATCH', changed: 'FILE', recordedSha256: 'aaa111', presentSha256: 'bbb222', recordedSizeBytes: '900', presentSizeBytes: '7', storeChangedAt: '2026-12-22T04:35:00.000Z', checkedAt: '2026-12-22T04:40:00.000Z',
  },
  administrator: null, officer: null,
};
const act: api.OutsideReport['named'][number] = { at: '2026-12-22T04:35:00.000Z', account: 'ravi', holder: 'PERSONAL', address: '10.0.0.7', program: 'aws-cli', operation: 's3_PutObject', target: 'k', exact: true };
const report: api.OutsideReport = { ...summary, attribution: 'ACCOUNT_RECORDED', named: [act], others: [], refused: [], sessions: [], gaps: [], storeTimeFits: true, mayLookAs: 'ADMINISTRATOR' };
const recording: api.RecordingState = {
  recorder: 'RUNNING', lastSignAt: '2026-12-22T04:40:00.000Z', sources: { FILES: 'LIVE', DATABASE_LOG: 'LIVE', DATABASE_ROWS: 'LIVE' }, accounts: { database: 'SEPARATE', files: 'SEPARATE' },
  switchedOff: [], forwarding: 'OFF', files: { stored: 10, checked: 9, oldestCheckAt: '2026-12-21T04:40:00.000Z', locked: 1, notCheckable: 1 },
};

const show = (node: React.ReactNode) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{node}</QueryClientProvider>);
async function openReport(more: Partial<api.OutsideReport> = {}) {
  vi.mocked(api.fetchChange).mockResolvedValue({ ...report, ...more });
  show(<OutsideChanges />);
  fireEvent.click(await screen.findByRole('button', { name: 'Show what is known' }));
  await screen.findByText('What to do next');
  return document.body.textContent ?? '';
}

beforeEach(() => {
  vi.mocked(api.fetchChanges).mockReset().mockResolvedValue([summary]);
  vi.mocked(api.fetchRecording).mockReset().mockResolvedValue(recording);
  vi.mocked(api.noteLook).mockReset().mockResolvedValue(report);
});
afterEach(cleanup);

describe('changes outside the application', () => {
  it('names the account, the address and the time, and never a person', async () => {
    const text = await openReport();
    expect(text).toContain('The account ravi is recorded for this change.');
    expect(text).toContain('An account is not a person');
    expect(text).toContain('10.0.0.7');
    expect(text).toContain('10:05:00');
    expect(text).toContain('aaa111');
    expect(text).toContain('bbb222');
    expect(text).toContain('Do not repair');
  });

  it('reads well without the file, which the cyber security head is not told', async () => {
    vi.mocked(api.fetchChanges).mockResolvedValue([{ ...summary, about: '', evidenceFileId: null, caseId: null }]);
    const text = await openReport({ about: '', evidenceFileId: null, caseId: null, mayLookAs: null, administrator: { name: 'Asha', at: summary.createdAt, note: '' } });
    expect(text).toContain('Found 22 Dec 2026, 10:10:00 IST');
    expect(text).not.toContain('·');
    expect(text).toContain('Asha looked 22 Dec 2026');
    expect(screen.queryByRole('button', { name: 'I have looked at this' })).not.toBeInTheDocument();
  });

  it('says of a shared key that it leads to nobody', async () => {
    expect(await openReport({ attribution: 'SHARED_ACCOUNT', named: [{ ...act, account: 'root', holder: 'SHARED' }] })).toContain('More than one person or program can use the account root');
  });

  it('says "not known" and the time without records', async () => {
    const text = await openReport({ attribution: 'RECORDS_MISSING', named: [], gaps: [{ source: 'COLLECTOR', from: '2026-12-22T04:32:00.000Z', to: '2026-12-22T05:11:00.000Z', how: 'AWAY' }] });
    expect(text).toContain('Not known.');
    expect(text).toContain('No records from 10:02 to 10:41');
  });

  it('does not call records that were read late missing', async () => {
    const text = await openReport({ gaps: [{ source: 'COLLECTOR', from: '2026-12-22T04:32:00.000Z', to: '2026-12-22T05:11:00.000Z', how: 'LATE' }] });
    expect(text).not.toContain('No records from');
    expect(text).toContain('Read late');
  });

  it('sends the note of the person who looked', async () => {
    await openReport();
    fireEvent.change(screen.getByRole('textbox', { name: /What you found/ }), { target: { value: 'Asked the store administrator.' } });
    fireEvent.click(screen.getByRole('button', { name: 'I have looked at this' }));
    await waitFor(() => expect(api.noteLook).toHaveBeenCalledWith('o1', 'Asked the store administrator.'));
  });

  it('offers no form to somebody who has already looked', async () => {
    await openReport({ mayLookAs: null });
    expect(screen.queryByRole('button', { name: 'I have looked at this' })).toBeNull();
  });

  it('does not call a list that could not be read empty', async () => {
    vi.mocked(api.fetchChanges).mockRejectedValue(new Error('Forbidden'));
    show(<OutsideChanges />);
    expect((await screen.findByRole('alert')).textContent).toContain('could not be loaded');
    expect(screen.queryByText('Nothing is open.')).toBeNull();
  });

  it('stays silent on a case where nothing is open', async () => {
    vi.mocked(api.fetchChanges).mockResolvedValue([]);
    const { container } = show(<OutsideChanges caseId="c1" />);
    await waitFor(() => expect(api.fetchChanges).toHaveBeenCalledWith({ state: 'OPEN', caseId: 'c1' }));
    expect(container.textContent).toBe('');
  });
});

describe('how well direct changes are recorded', () => {
  it('says so when there is one shared account', async () => {
    vi.mocked(api.fetchRecording).mockResolvedValue({ ...recording, accounts: { database: 'SHARED', files: 'SHARED' } });
    show(<RecordingStateCard />);
    expect(await screen.findByText(/One shared account: a direct change could not be traced to a person/)).toBeTruthy();
  });

  it('counts files that could not be checked and never calls them unchanged', async () => {
    show(<RecordingStateCard />);
    expect(await screen.findByText(/1 could not be checked/)).toBeTruthy();
  });

  it('says so when the recorder has stopped', async () => {
    vi.mocked(api.fetchRecording).mockResolvedValue({ ...recording, recorder: 'STOPPED' });
    show(<RecordingStateCard />);
    expect(await screen.findByText(/The recorder is not running/)).toBeTruthy();
  });
});
