import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

/**
 * The line that runs through a case file, with a mark for each thing on it. The strokes are the ones of the link chart: a full
 * mark stands on something recorded, a dashed marigold one on something software worked out and a person has to look at.
 */
export type ThreadTone = 'recorded' | 'check' | 'failed' | 'quiet';

const MARK: Record<ThreadTone, string> = {
  recorded: 'border-primary bg-primary',
  check: 'border-dashed border-attention-fill bg-card',
  failed: 'border-threat bg-threat',
  quiet: 'border-muted-foreground/60 bg-card',
};

export function Thread({ children, label, className }: { children: ReactNode; label?: string; className?: string }) {
  return <ul aria-label={label} className={cn('relative before:absolute before:bottom-6 before:left-[7px] before:top-6 before:w-px before:bg-border', className)}>{children}</ul>;
}

export function ThreadItem({ tone, children, className }: { tone: ThreadTone; children: ReactNode; className?: string }) {
  return (
    <li className={cn('relative pl-8', className)}>
      <span aria-hidden="true" className={cn('absolute left-0 top-1/2 size-[15px] -translate-y-1/2 rounded-full border-2 ring-4 ring-card', MARK[tone])} />
      {children}
    </li>
  );
}
