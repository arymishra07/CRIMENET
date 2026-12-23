'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { fetchChanges, type OutsideSummary } from '../../api/outside-changes';
import { OutsideReportView } from './outside-report';
import { titleOf, when } from './outside-words';

function ChangeRow({ change }: { change: OutsideSummary }) {
  const [open, setOpen] = useState(false);
  return (
    <li className="space-y-3 py-4 text-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="border-l-2 border-threat pl-3">
          <p className="font-medium">{titleOf(change)}</p>
          <p className="break-all text-muted-foreground">Found {when(change.createdAt)}{change.about && (change.kind === 'FILE' || change.kind === 'OBJECT') ? ` · ${change.about}` : ''}</p>
        </div>
        <Button size="sm" variant="outline" aria-expanded={open} onClick={() => setOpen((v) => !v)}>{open ? 'Hide' : 'Show what is known'}</Button>
      </div>
      {open && <OutsideReportView id={change.id} />}
    </li>
  );
}

/** Changes made without the application: all of them, or those of one file or case. For one of these, nothing is shown while nothing is open. */
export function OutsideChanges({ evidenceFileId, caseId }: { evidenceFileId?: string; caseId?: string }) {
  const [state, setState] = useState<'OPEN' | 'CLOSED'>('OPEN');
  const filter = { state, ...(evidenceFileId ? { evidenceFileId } : {}), ...(caseId ? { caseId } : {}) };
  const changes = useQuery({ queryKey: ['outside-changes', filter], queryFn: () => fetchChanges(filter), retry: false });
  const part = Boolean(evidenceFileId || caseId);
  if (part && (changes.isPending || changes.data?.length === 0)) return null;

  return (
    <section aria-label="Changes outside the application" className="space-y-3">
      {part ? !evidenceFileId && <h3 className="text-sm font-semibold">Changed outside the application</h3> : (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="max-w-prose text-sm text-muted-foreground">Files and rows that somebody changed directly in the file store or the database, not through this application.</p>
          <NativeSelect aria-label="Show" value={state} onChange={(event) => setState(event.target.value as typeof state)}>
            <NativeSelectOption value="OPEN">Open</NativeSelectOption>
            <NativeSelectOption value="CLOSED">Closed</NativeSelectOption>
          </NativeSelect>
        </div>
      )}
      {changes.isPending && <p role="status">Loading...</p>}
      {changes.isError && (
        <div role="alert" className="space-y-2 text-sm">
          <p>The changes could not be loaded: {changes.error.message}</p>
          <Button size="sm" variant="outline" onClick={() => void changes.refetch()}>Try again</Button>
        </div>
      )}
      {changes.data?.length === 0 && <p className="text-sm">{state === 'OPEN' ? 'Nothing is open.' : 'Nothing has been closed.'}</p>}
      {changes.data && changes.data.length > 0 && <ul className="divide-y">{changes.data.map((change) => <ChangeRow key={change.id} change={change} />)}</ul>}
    </section>
  );
}
