// @ts-nocheck
import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { CasesEmptyState } from '@/features/cases/components/workbench/empty-state';
import { CasesFilters } from '@/features/cases/components/workbench/cases-filters';
import { CasesBoard } from '@/features/cases/components/workbench/cases-board';
import { CasesTable } from '@/features/cases/components/workbench/cases-table';
import { CasesWorkbench } from '@/features/cases/components/workbench/cases-workbench';

// Mock next/navigation
vi.mock('next/navigation', () => ({
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    prefetch: vi.fn(),
  }),
}));

// Mock auth client
vi.mock('@/features/auth/lib/auth-client', () => ({
  useSession: () => ({
    data: {
      user: {
        id: 'user-1',
        name: 'Inspector Vijay',
        role: 'INSPECTOR',
        policeStationId: 'station-central',
      },
    },
    isPending: false,
  }),
}));

vi.mock('@/lib/hooks/use-can', () => ({ useCan: () => true }));

// Mock Sentinel DataTable
vi.mock('@/components/sentinel/core/data-table', () => ({
  DataTable: ({ data, columns, onRowClick }: any) => (
    <div data-testid="sentinel-datatable">
      <table>
        <tbody>
          {data.map((row: any) => (
            <tr key={row.id} onClick={() => onRowClick?.(row)}>
              <td>{row.firNumber || row.id}</td>
              <td>{row.classification}</td>
              <td>{row.status}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  ),
}));

const mockCases = [
  {
    id: 'case-1',
    firNumber: 'FIR-2026-001',
    title: 'Cyber Fraud Investigation',
    narrative: 'Phishing syndicate operating via forged SIMs',
    status: 'OPEN',
    classification: 'ROUTINE',
    severity: 'MEDIUM',
    evidenceReadiness: 60,
    policeStationId: 'station-central',
    updatedAt: new Date().toISOString(),
    createdAt: new Date().toISOString(),
  },
  {
    id: 'case-2',
    firNumber: 'FIR-2026-002',
    title: 'High Seas Contraband',
    narrative: 'Sensitive cross-border trafficking syndicate',
    status: 'UNDER_INVESTIGATION',
    classification: 'RESTRICTED',
    severity: 'CRITICAL',
    evidenceReadiness: 85,
    policeStationId: 'station-central',
    updatedAt: new Date().toISOString(),
    createdAt: new Date().toISOString(),
  },
  {
    id: 'case-3',
    firNumber: 'FIR-2026-003',
    title: 'Financial Embezzlement',
    narrative: 'Chargesheet filed in court',
    status: 'CLOSED',
    classification: 'SENSITIVE',
    severity: 'LOW',
    evidenceReadiness: 100,
    policeStationId: 'station-north',
    updatedAt: new Date().toISOString(),
    createdAt: new Date().toISOString(),
  },
];

function renderWithClient(ui: React.ReactElement) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
}

describe('Cases Workbench Feature', () => {
  describe('CasesEmptyState', () => {
    it('renders onboarding guidance with FIR and CDR hints', () => {
      render(<CasesEmptyState type="onboarding" />);
      expect(screen.getByText(/Upload FIR First/i)).toBeDefined();
      expect(screen.getByText(/Then Ingest CDR/i)).toBeDefined();
      expect(screen.getByText(/Analyze Links/i)).toBeDefined();
      expect(screen.getByText(/Investigation Workbench Ready/i)).toBeDefined();
    });

    it('renders filter empty state and calls reset callback', () => {
      const handleReset = vi.fn();
      render(
        <CasesEmptyState
          type="no-filter-match"
          searchQuery="NonexistentFIR"
          onResetFilters={handleReset}
        />
      );
      expect(screen.getByText(/No matching cases found/i)).toBeDefined();
      const resetBtn = screen.getByRole('button', { name: /Reset All Filters/i });
      fireEvent.click(resetBtn);
      expect(handleReset).toHaveBeenCalledTimes(1);
    });
  });

  describe('CasesFilters', () => {
    it('renders all saved view buttons with counts', () => {
      const handleChange = vi.fn();
      const filters = {
        savedView: 'all',
        search: '',
        status: 'ALL',
        classification: 'ALL',
        staleDays: 30,
      };

      render(
        <CasesFilters
          filters={filters}
          onChange={handleChange}
          onReset={vi.fn()}
          counts={{ all: 10, my_cases: 2, restricted: 1 }}
        />
      );

      expect(screen.getByRole('button', { name: /All Cases/i })).toBeDefined();
      expect(screen.getByRole('button', { name: /My Cases/i })).toBeDefined();
      expect(screen.getByRole('button', { name: /My Station/i })).toBeDefined();
      expect(screen.getByRole('button', { name: /Open or on hold/i })).toBeDefined();
      expect(screen.getByRole('button', { name: /Stale/i })).toBeDefined();
      // Cases carry no severity, so there is no view that claims to filter by it.
      expect(screen.queryByRole('button', { name: /Severity/i })).toBeNull();
      expect(screen.getByRole('button', { name: /Restricted/i })).toBeDefined();

      // Click "Restricted" preset
      fireEvent.click(screen.getByRole('button', { name: /Restricted/i }));
      expect(handleChange).toHaveBeenCalledWith(
        expect.objectContaining({ savedView: 'restricted', classification: 'RESTRICTED' })
      );
    });
  });

  describe('CasesBoard', () => {
    it('groups cases into 4 status columns', () => {
      render(<CasesBoard cases={mockCases} />);
      expect(screen.getByRole('heading', { name: 'Open' })).toBeDefined();
      expect(screen.getByText('Under investigation')).toBeDefined();
      expect(screen.getByText('Closed')).toBeDefined();
      expect(screen.getByText('Archived')).toBeDefined();

      expect(screen.getByText('FIR-2026-001')).toBeDefined();
      expect(screen.getByText('FIR-2026-002')).toBeDefined();
      expect(screen.getByText('FIR-2026-003')).toBeDefined();
    });

    it('shows no score, severity or officer the case list did not send', () => {
      render(<CasesBoard cases={mockCases} />);
      expect(screen.queryByText(/Readiness/i)).toBeNull();
      expect(screen.queryByText(/\d+%/)).toBeNull();
      expect(screen.queryByText(/critical|medium|low/i)).toBeNull();
      expect(screen.getAllByText('Unassigned')).toHaveLength(mockCases.length);
    });
  });

  describe('CasesTable', () => {
    it('renders cases and supports selection', () => {
      const handleToggle = vi.fn();
      const handleSelectAll = vi.fn();

      render(
        <CasesTable
          data={mockCases}
          selectedIds={new Set(['case-1'])}
          onToggleSelect={handleToggle}
          onSelectAll={handleSelectAll}
        />
      );

      expect(screen.getByTestId('sentinel-datatable')).toBeDefined();
      expect(screen.getByText('FIR-2026-001')).toBeDefined();
      expect(screen.getByText(/1 selected/i)).toBeDefined();
    });
  });

  describe('CasesWorkbench', () => {
    it('toggles between Table, Board, and Timeline views', () => {
      renderWithClient(<CasesWorkbench initialCases={mockCases} />);

      // Default is Table view
      expect(screen.getByTestId('sentinel-datatable')).toBeDefined();

      // Toggle to Board view
      const boardBtn = screen.getByRole('button', { name: /Board/i });
      fireEvent.click(boardBtn);
      expect(screen.getByRole('heading', { name: 'Open' })).toBeDefined();
      expect(screen.getAllByText('Under investigation').length).toBeGreaterThan(0);

      // Toggle to Timeline view
      const timelineBtn = screen.getByRole('button', { name: /Timeline/i });
      fireEvent.click(timelineBtn);
      expect(screen.getByText(/Cases by last update/i)).toBeDefined();
    });
  });
});
