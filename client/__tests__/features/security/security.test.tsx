import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import AuditLogPage from '@/app/(protected)/admin/audit-log/page';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

// Mock dependencies
vi.mock('lucide-react', () => ({
  Shield: () => <div data-testid="shield-icon" />,
  ShieldAlert: () => <div data-testid="shield-alert-icon" />,
  Search: () => <div data-testid="search-icon" />,
  UserX: () => <div data-testid="user-x-icon" />,
  ClipboardCheck: () => <div data-testid="clipboard-check-icon" />,
  CheckCircle: () => <div data-testid="check-circle-icon" />,
  RefreshCw: () => <div data-testid="refresh-cw-icon" />,
  Eye: () => <div data-testid="eye-icon" />,
  EyeOff: () => <div data-testid="eye-off-icon" />,
  ShieldCheck: () => <div data-testid="shield-check-icon" />,
}));

vi.mock('@/features/security/components/overview/chain-integrity-card', () => ({
  ChainIntegrityCard: () => <div data-testid="chain-integrity-card">Integrity Verified</div>
}));

vi.mock('@/features/security/components/overview/security-stats', () => ({
  SecurityStats: () => <div data-testid="security-stats">Security Stats</div>
}));

vi.mock('@/features/security/components/explorer/audit-explorer', () => ({
  AuditExplorer: () => <div data-testid="audit-explorer">Audit Explorer</div>
}));

vi.mock('@/features/security/components/alerts/security-alerts', () => ({
  SecurityAlerts: () => <div data-testid="security-alerts">Alerts list</div>
}));

let mayHandleAlerts = false;
vi.mock('@/lib/hooks/use-can', () => ({ useCan: () => mayHandleAlerts }));

vi.mock('@/features/security/components/ledger/ledger-explorer', () => ({
  LedgerExplorer: () => <div data-testid="ledger-explorer">Ledger Explorer</div>
}));

const queryClient = new QueryClient();

describe('Audit log page', () => {
  const renderWithProviders = (component: React.ReactElement) => {
    return render(
      <QueryClientProvider client={queryClient}>
        {component}
      </QueryClientProvider>
    );
  };

  it('renders all tabs and defaults to overview', () => {
    renderWithProviders(<AuditLogPage />);
    expect(screen.getByRole('heading', { name: 'Audit log' })).toBeInTheDocument();
    
    // Check tabs exist
    expect(screen.getByRole('tab', { name: /Overview/i })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /Entries/i })).toBeInTheDocument();

    // Default tab content is visible
    expect(screen.getByTestId('chain-integrity-card')).toBeInTheDocument();
  });

  it('switches to explorer tab when clicked', async () => {
    renderWithProviders(<AuditLogPage />);
    
    const explorerTab = screen.getByRole('tab', { name: /Entries/i });
    fireEvent.click(explorerTab);

    await waitFor(() => {
      expect(screen.getByTestId('audit-explorer')).toBeInTheDocument();
    });
  });

  it('offers alerts only to those who may handle them', () => {
    mayHandleAlerts = false;
    renderWithProviders(<AuditLogPage />);
    expect(screen.queryByRole('tab', { name: 'Alerts' })).not.toBeInTheDocument();
    mayHandleAlerts = true;
    renderWithProviders(<AuditLogPage />);
    expect(screen.getByRole('tab', { name: 'Alerts' })).toBeInTheDocument();
    mayHandleAlerts = false;
  });
});
