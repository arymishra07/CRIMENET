import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { CaseStanding, standingOf } from '@/features/cases/components/case-standing';
import type { CaseOverviewData } from '@/features/cases/api/case-overview';

const overview = (part: Partial<CaseOverviewData>) => ({ evidence: null, pendingReviews: null, ...part }) as CaseOverviewData;

describe('what waits in a case', () => {
  it('lists the worst first, and tells a file that waits from one that is being read', () => {
    const list = standingOf(overview({
      evidence: { total: 9, byStatus: { COMPLETED: 1, FAILED: 1, QUARANTINED: 1, NEEDS_REVIEW: 2, UPLOADED: 1, SCANNING: 1, QUEUED: 1, PROCESSING: 1 }, looksLikeFir: 1, waiting: 2 },
      pendingReviews: 3,
    }));
    expect(list.map(({ words }) => words)).toEqual([
      '1 file is held back', '1 file could not be read', '2 files need a check', '1 file looks like an FIR', '2 files: are they FIRs?', '3 identity matches to decide', '3 files wait to be read', '1 file is being read',
    ]);
  });

  it('says nothing about a part of the case the officer may not see, and nothing when all is done', () => {
    expect(standingOf(overview({}))).toEqual([]);
    const { container } = render(<CaseStanding overview={overview({ evidence: { total: 2, byStatus: { COMPLETED: 2 } }, pendingReviews: 0 })} onOpen={() => {}} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('opens the tab where it can be dealt with', () => {
    const open = vi.fn();
    render(<CaseStanding overview={overview({ evidence: { total: 1, byStatus: { FAILED: 1 } }, pendingReviews: 1 })} onOpen={open} />);
    fireEvent.click(screen.getByRole('button', { name: '1 file could not be read' }));
    fireEvent.click(screen.getByRole('button', { name: '1 identity match to decide' }));
    expect(open.mock.calls).toEqual([['evidence'], ['review']]);
  });
});
