import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ChartInspector, type InspectorProps } from '@/features/link-chart/components/chart-inspector';

const base: InspectorProps = {
    view: {
        nodes: [
            { id: 'a', kind: 'account', label: '1111', detail: 'Sample Bank', protected: false },
            { id: 'b', kind: 'account', label: '2222', detail: null, protected: false },
        ],
        links: [
            {
                id: 'money', source: 'a', target: 'b', kind: 'money', note: null, confirmed: true, evidenceIds: ['f1'],
                events: [{ at: '2026-01-02T10:00:00Z', evidenceId: 'f1', amount: 5000 }],
            },
            { id: 'guess', source: 'a', target: 'b', kind: 'predicted', note: null, confirmed: false, evidenceIds: [], events: [] },
        ],
    },
    evidence: [{ id: 'f1', fileName: 'statement.csv', uploadedAt: '2026-01-03T00:00:00Z' }],
    pickedNode: null,
    pickedLink: null,
    focused: false,
    pathFrom: null,
    path: null,
    onPickNode: vi.fn(),
    onPickLink: vi.fn(),
    onFocus: vi.fn(),
    onShowAll: vi.fn(),
    onPathFrom: vi.fn(),
    onOpenFile: vi.fn(),
};

describe('the chart details panel', () => {
    it('opens the file a line came from', () => {
        render(<ChartInspector {...base} pickedLink="money" />);
        fireEvent.click(screen.getByRole('button', { name: 'statement.csv' }));
        expect(base.onOpenFile).toHaveBeenCalledWith(base.evidence[0]);
    });

    it('says plainly when nothing records a suggested line', () => {
        render(<ChartInspector {...base} pickedLink="guess" />);
        expect(screen.getByText(/Nothing records this/)).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'statement.csv' })).not.toBeInTheDocument();
    });

    it('says which way money went from the picked account', () => {
        render(<ChartInspector {...base} pickedNode="b" />);
        expect(screen.getByRole('button', { name: /from 1111/ })).toBeInTheDocument();
    });
});
