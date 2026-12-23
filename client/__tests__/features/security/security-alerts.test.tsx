import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SecurityAlerts } from '@/features/security/components/alerts/security-alerts';
import * as api from '@/features/security/api/security-alerts';

vi.mock('@/features/security/api/security-alerts', () => ({ fetchAlerts: vi.fn(), setAlertStatus: vi.fn() }));

const alert: api.SecurityAlert = {
  id: 'a1',
  kind: 'VOLUME_ALERT',
  severity: 'HIGH',
  status: 'OPEN',
  createdAt: '2026-12-16T09:00:00.000Z',
  user: { id: 'u1', name: 'Officer One', role: 'INSPECTOR' },
  handledBy: null,
  facts: [{ name: 'threshold', value: '50' }],
};

function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <SecurityAlerts />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.mocked(api.fetchAlerts).mockReset().mockResolvedValue([alert]);
  vi.mocked(api.setAlertStatus).mockReset().mockResolvedValue();
});

describe('security alerts', () => {
  it('shows what the server holds and closes an alert', async () => {
    show();
    expect(await screen.findByText('Volume alert · High')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(api.setAlertStatus).toHaveBeenCalledWith('a1', 'CLOSED'));
  });

  it('says so when nothing is waiting', async () => {
    vi.mocked(api.fetchAlerts).mockResolvedValue([]);
    show();
    expect(await screen.findByText('No alert is waiting.')).toBeTruthy();
  });

  it('does not show an empty list when the alerts could not be read', async () => {
    vi.mocked(api.fetchAlerts).mockRejectedValue(new Error('Forbidden'));
    show();
    expect((await screen.findByRole('alert')).textContent).toContain('could not be loaded');
    expect(screen.queryByText('No alert is waiting.')).toBeNull();
  });
});
