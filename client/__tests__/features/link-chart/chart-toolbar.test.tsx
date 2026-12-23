import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ChartToolbar } from '@/features/link-chart/components/chart-toolbar';
import { EVERYTHING } from '@/features/link-chart/model';
import { DEFAULT_STYLE } from '@/features/link-chart/look';
import type { ChartLink, ChartNode } from '@/features/link-chart/types';

const nodes: ChartNode[] = [
    { id: 'p1', kind: 'person', label: 'Sanjay Rawat', detail: null, protected: false },
    { id: 'ph1', kind: 'phone', label: '+919810000002', detail: null, protected: false },
];
const links: ChartLink[] = [
    { id: 'l1', source: 'p1', target: 'ph1', kind: 'owns', note: null, confirmed: true, evidenceIds: [], events: [] },
];

function toolbar() {
    return render(
        <ChartToolbar
            nodes={nodes}
            links={links}
            options={EVERYTHING}
            onChange={vi.fn()}
            mode="web"
            onMode={vi.fn()}
            span={[0, 1000]}
            style={DEFAULT_STYLE}
            onStyle={vi.fn()}
            onFind={vi.fn()}
        />,
    );
}

describe('ChartToolbar on a phone', () => {
    it('folds the filters away until the Filters button is pressed', () => {
        toolbar();
        const button = screen.getByRole('button', { name: 'Filters' });
        const filters = document.getElementById(button.getAttribute('aria-controls') as string) as HTMLElement;
        const chips = screen.getByRole('group', { name: 'What to show', hidden: true });

        expect(button.getAttribute('aria-expanded')).toBe('false');
        expect(filters.className).toContain('hidden');
        expect(chips.className).toContain('hidden');

        fireEvent.click(button);

        expect(screen.getByRole('button', { name: 'Hide filters' }).getAttribute('aria-expanded')).toBe('true');
        expect(filters.className).not.toMatch(/(^| )hidden( |$)/);
        expect(chips.className).not.toMatch(/(^| )hidden( |$)/);
    });

    it('keeps Find on screen whether or not the filters are open', () => {
        toolbar();
        expect(screen.getByRole('search')).toBeTruthy();
    });
});
