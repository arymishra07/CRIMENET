import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { HomeScreen } from '@/features/dashboard/components/home-screen';
import { tasksOf } from '@/features/dashboard/components/waiting';
import type { DashboardSummary } from '@/features/dashboard/api/use-dashboard-summary';

const none: DashboardSummary = {
    role: 'INSPECTOR', cases: null, files: null, toDecide: null, myRequests: null,
    security: null, accounts: null, generatedAt: '2026-01-02T06:00:00Z',
};
const request = (id: string, dueAt: string) => ({ id, requester: 'Asking Officer', purpose: 'ACTIVE_INVESTIGATION', caseNumber: '9/2026', urgency: 'URGENT', dueAt });

describe('what waits for an officer', () => {
    it('puts what has failed before what needs a check, and what runs by itself last', () => {
        const tasks = tasksOf({ ...none, files: { processing: 4, needsReview: 2, failed: 1 }, toDecide: [request('r', '2026-01-03T00:00:00Z') as never] });
        expect(tasks.map(({ tone, count }) => [tone, count])).toEqual([['failed', 1], ['check', 1], ['check', 2], ['quiet', 4]]);
    });

    it('names the earliest time a decision is due', () => {
        const [task] = tasksOf({ ...none, toDecide: [request('late', '2026-02-09T06:30:00Z'), request('soon', '2026-01-03T06:30:00Z')] as never });
        expect(task!.why).toMatch(/3 Jan 2026/);
    });

    it('says one thing in the singular and leads to it', () => {
        render(<HomeScreen summary={{ ...none, files: { processing: 0, needsReview: 0, failed: 1 } }} />);
        const list = screen.getByRole('region', { name: 'Waiting for you' });
        expect(within(list).getByRole('link', { name: /1 ?file could not be read/ })).toHaveAttribute('href', '/cases');
        expect(within(list).queryByText(/needs? your check/)).not.toBeInTheDocument();
    });

    it('offers a new case only to those who may register one', () => {
        const summary = { ...none, cases: { open: 0, items: [] } };
        const { rerender } = render(<HomeScreen summary={summary} />);
        expect(screen.queryByRole('link', { name: 'New case' })).not.toBeInTheDocument();
        rerender(<HomeScreen summary={summary} mayRegister />);
        expect(screen.getAllByRole('link', { name: 'New case' })[0]).toBeInTheDocument();
    });
});
