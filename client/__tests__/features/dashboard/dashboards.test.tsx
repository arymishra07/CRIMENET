import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { HomeScreen } from '@/features/dashboard/components/home-screen';
import type { DashboardSummary } from '@/features/dashboard/api/use-dashboard-summary';

const none: DashboardSummary = {
    role: 'INSPECTOR', cases: null, files: null, toDecide: null, myRequests: null,
    security: null, accounts: null, generatedAt: '2026-01-02T06:00:00Z',
};

describe('home screen', () => {
    it('shows an officer their cases by number, never by record id', () => {
        render(<HomeScreen summary={{
            ...none,
            cases: { open: 1, items: [{ id: 'cm-record-id', number: '7/2026', offence: 'VEHICLE_THEFT', station: 'Sample station', updatedAt: '2026-01-01T00:00:00Z', files: 1 }] },
            files: { processing: 0, needsReview: 0, failed: 0 },
            toDecide: [],
        }} />);
        expect(screen.getByRole('link', { name: /7\/2026/ })).toHaveAttribute('href', '/cases/cm-record-id');
        expect(screen.getByText('Vehicle theft')).toBeInTheDocument();
        expect(screen.queryByText(/cm-record-id/)).not.toBeInTheDocument();
        expect(screen.getByText('Nothing is waiting or has failed.')).toBeInTheDocument();
        expect(screen.queryByText('Security')).not.toBeInTheDocument();
    });

    it('lists requests to decide in plain words', () => {
        render(<HomeScreen summary={{
            ...none, role: 'SUPERVISOR',
            toDecide: [{ id: 'r', requester: 'Asking Officer', purpose: 'ACTIVE_INVESTIGATION', caseNumber: '9/2026', urgency: 'URGENT', dueAt: '2026-01-03T00:00:00Z' }],
        }} />);
        expect(screen.getByText('Waiting for your decision (1)')).toBeInTheDocument();
        expect(screen.getByText(/Active investigation, urgent/)).toBeInTheDocument();
    });

    it('gives the auditor counts and no case list', () => {
        render(<HomeScreen summary={{ ...none, role: 'AUDIT_LOGGER', security: { openAlerts: [], tripwireHits: 3, emergencyAccess: 0 } }} />);
        expect(screen.getByText('No alert is open.')).toBeInTheDocument();
        expect(screen.getByText('Tripwire hits recorded')).toBeInTheDocument();
        expect(screen.queryByText(/Open cases/)).not.toBeInTheDocument();
        expect(screen.queryByText(/chain|intact|healthy/i)).not.toBeInTheDocument();
    });
});
