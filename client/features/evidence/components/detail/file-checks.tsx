'use client';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Note } from '@/features/cases/components/states';
import type { AppError } from '@/lib/api/error';
import { useFileChecks, type CheckPlace, type FileCheck, type FileChecks as Checks } from '../../api/file-checks';
import { Clashes, madeBy, PlaceButton, type WayTo } from './clash';

const STATE: Record<FileCheck['state'], { name: string; badge: 'outline' | 'destructive' | 'secondary' }> = {
  NO_PROBLEM_FOUND: { name: 'No problem found', badge: 'outline' },
  PROBLEM: { name: 'Problem', badge: 'destructive' },
  NEEDS_OFFICER: { name: 'An officer has to look', badge: 'secondary' },
  NOT_FINISHED: { name: 'Not finished', badge: 'secondary' },
  FAILED: { name: 'Failed', badge: 'destructive' },
  NOT_POSSIBLE: { name: 'Not possible', badge: 'secondary' },
};
const LINE: Record<Checks['headline']['state'], string> = {
  LOCKED: 'border-destructive text-destructive', PROBLEM: 'border-destructive text-destructive', CLASH: 'border-attention', NEEDS_OFFICER: 'border-attention',
  NOT_COMPLETE: 'border-attention', NO_CHECKS: '', NO_PROBLEM_FOUND: '',
};
/** The heading under which each part is shown: first those of this panel, then those of the page behind it. */
const HEADING: Partial<Record<CheckPlace['part'], string>> = {
  INTEGRITY: 'How this file is kept', SIGNATURES: 'Signatures in the PDF', TIMES: 'Time before upload', TEXT: 'Text of the file and its pages', RECORDING: 'Tracks', STEPS: 'What was done with it',
  AMOUNTS: 'Amount checks', REFERENCES: 'Authorised references', LINKS: 'Links between files',
};
const BEHIND: CheckPlace['part'][] = ['AMOUNTS', 'REFERENCES', 'LINKS'];
const sectionOf = (heading: string) => document.querySelector(`section[aria-label="${heading}"]`);

/** Every check of the file beside the others. The order and the sentences are the server's: nothing is added up. */
export function FileChecks({ caseId, fileId, onOpenPage, onClose }: { caseId: string; fileId: string; onOpenPage?: (page: number) => void; onClose: () => void }) {
  const query = useFileChecks(caseId, fileId);
  if (query.isPending) return <p role="status" className="text-sm">Loading the checks...</p>;
  if (query.error) {
    if ((query.error as AppError).status === 403) return <Note>Only officers of this case see the checks of its files.</Note>;
    return (
      <p className="text-sm text-destructive">
        The checks could not be loaded: {query.error.message} <Button size="sm" variant="outline" onClick={() => void query.refetch()}>Try again</Button>
      </p>
    );
  }
  const { headline, clashes, checks, note } = query.data;
  const wayTo: WayTo = ({ part, evidenceFileId, page }) => {
    if (page && evidenceFileId === fileId && onOpenPage && !BEHIND.includes(part)) return { label: `Open page ${page}`, go: () => onOpenPage(page) };
    const heading = HEADING[part];
    // The page behind this panel is not always the evidence of the case.
    if (!heading || (BEHIND.includes(part) && !sectionOf(heading))) return null;
    return {
      label: `Show under "${heading}"`,
      go: () => {
        if (!BEHIND.includes(part)) return sectionOf(heading)?.scrollIntoView({ block: 'start' });
        onClose();
        setTimeout(() => sectionOf(heading)?.scrollIntoView({ block: 'start' }), 0);
      },
    };
  };
  const { length } = headline.notRun;

  return (
    <div className="space-y-3">
      <p className={`rounded-md border p-3 text-sm font-medium ${LINE[headline.state]}`}>{headline.text}</p>
      {length > 0 && <p className="text-sm">{length === 1 ? '1 check' : `${length} checks`} gave no result: {headline.notRun.join(', ')}.</p>}
      <Clashes clashes={clashes} wayTo={wayTo} />
      {checks.length > 0 && (
        <details open={clashes.length === 0}>
          <summary className="cursor-pointer text-sm">All checks: {checks.length}</summary>
          <ul className="mt-2 divide-y" aria-label="All checks">
            {checks.map((check) => (
              <li key={check.id} className="space-y-1 py-2 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant={STATE[check.state].badge}>{STATE[check.state].name}</Badge>
                  <span className="font-medium">{check.name}</span>
                  {check.of && <span className="text-muted-foreground">{check.of}</span>}
                </div>
                <p>{check.says}</p>
                <p className="flex flex-wrap gap-x-3 text-xs text-muted-foreground"><PlaceButton way={wayTo(check.place)} />{madeBy(check)}</p>
              </li>
            ))}
          </ul>
        </details>
      )}
      <Note>{note}</Note>
    </div>
  );
}
