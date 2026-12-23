'use client';

import { cn } from '@/lib/utils';
import type { CaseOverviewData } from '../api/case-overview';

type Tone = 'failed' | 'check' | 'quiet';
interface Standing { tone: Tone; words: string; tab: string }

const MARK: Record<Tone, string> = {
  failed: 'border-threat bg-threat',
  check: 'border-dashed border-attention-fill',
  quiet: 'border-muted-foreground/60',
};
const some = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/** What has to be done in this case, worst first. A section the officer may not see is not mentioned. */
export function standingOf({ evidence, pendingReviews }: CaseOverviewData): Standing[] {
  const { FAILED = 0, QUARANTINED = 0, NEEDS_REVIEW = 0, UPLOADED = 0, SCANNING = 0, QUEUED = 0, PROCESSING = 0 } = evidence?.byStatus ?? {};
  // A file can wait for its virus scan as long as no scanner answers. That is not reading.
  const notYet = UPLOADED + SCANNING + QUEUED;
  const fir = evidence?.looksLikeFir ?? 0;
  const unasked = evidence?.waiting ?? 0;
  const list: Array<Standing & { count: number }> = [
    { count: QUARANTINED, tone: 'failed', words: some(QUARANTINED, 'file is held back', 'files are held back'), tab: 'evidence' },
    { count: FAILED, tone: 'failed', words: some(FAILED, 'file could not be read', 'files could not be read'), tab: 'evidence' },
    { count: NEEDS_REVIEW, tone: 'check', words: some(NEEDS_REVIEW, 'file needs a check', 'files need a check'), tab: 'evidence' },
    { count: fir, tone: 'check', words: some(fir, 'file looks like an FIR', 'files look like an FIR'), tab: 'evidence' },
    { count: unasked, tone: 'check', words: some(unasked, 'file: is it an FIR?', 'files: are they FIRs?'), tab: 'evidence' },
    { count: pendingReviews ?? 0, tone: 'check', words: some(pendingReviews ?? 0, 'identity match to decide', 'identity matches to decide'), tab: 'review' },
    { count: notYet, tone: 'quiet', words: some(notYet, 'file waits to be read', 'files wait to be read'), tab: 'evidence' },
    { count: PROCESSING, tone: 'quiet', words: some(PROCESSING, 'file is being read', 'files are being read'), tab: 'evidence' },
  ];
  return list.filter(({ count }) => count > 0);
}

export function CaseStanding({ overview, onOpen }: { overview: CaseOverviewData; onOpen: (tab: string) => void }) {
  const standing = standingOf(overview);
  if (standing.length === 0) return null;
  return (
    <ul aria-label="Waiting in this case" className="mb-4 flex flex-wrap gap-x-6 gap-y-2 rounded-lg border bg-card px-4 py-2.5">
      {standing.map(({ tone, words, tab }) => (
        <li key={words}>
          <button type="button" onClick={() => onOpen(tab)} className="group inline-flex items-center gap-2.5 rounded-sm text-sm font-medium">
            <span aria-hidden="true" className={cn('size-3 shrink-0 rounded-full border-2', MARK[tone])} />
            <span className="group-hover:underline">{words}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}
