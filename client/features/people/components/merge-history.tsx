"use client";

import React, { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { EmptyState } from '@/components/sentinel/core/empty-state';
import { StatusPill } from '@/components/sentinel/core/status-pill';
import { useCan } from '@/lib/hooks/use-can';
import type { MergeRecord } from '../api/types';
import { useUndoMerge } from '../api/use-people';

/** Undoing moves records between two people, so it takes a second press. */
function UndoMerge({ mergeId }: { mergeId: string }) {
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState('');
  const undo = useUndoMerge();

  return (
    <div className="space-y-2">
      {asking ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-foreground/80">Put both records back as they were?</span>
          <label htmlFor={`undo-${mergeId}`} className="text-xs font-medium">Reason for undoing</label>
          <Textarea id={`undo-${mergeId}`} value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />
          <Button size="sm" disabled={!reason.trim() || undo.isPending} onClick={() => undo.mutate({ mergeId, reason: reason.trim() })}>
            Yes, undo
          </Button>
          <Button size="sm" variant="outline" disabled={undo.isPending} onClick={() => setAsking(false)}>
            Keep merged
          </Button>
        </div>
      ) : (
        <Button size="sm" variant="outline" onClick={() => setAsking(true)}>
          Undo merge
        </Button>
      )}
      {undo.error && (
        <p role="alert" className="text-xs text-destructive">
          {undo.error.message}
        </p>
      )}
    </div>
  );
}

export function MergeHistory({ merges }: { merges: MergeRecord[] }) {
  const canUndo = useCan('entityResolution', 'unmerge');
  if (merges.length === 0) {
    return <EmptyState title="No merge history" description="No merge of this record is visible in cases you can read." />;
  }
  return (
    <div className="space-y-3">
      <ul className="space-y-3">
        {merges.map((merge) => (
          <li key={merge.id} className="space-y-2 rounded-xl border border-foreground/15 bg-background p-4 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-semibold text-foreground">
                {merge.sourceName ?? 'Name not shown'} merged into {merge.targetName ?? 'Name not shown'}
              </p>
              <StatusPill status={merge.undoneAt ? 'warning' : 'success'} label={merge.undoneAt ? 'UNDONE' : 'ACTIVE'} />
            </div>
            <p className="text-xs text-foreground/60">
              {merge.mergedAt.slice(0, 10)} by {merge.mergedByName}
              {merge.undoneAt ? ` · undone ${merge.undoneAt.slice(0, 10)}` : ''}
            </p>
            <p className="text-xs text-foreground/80">Reason: {merge.reason ?? 'Not recorded'}</p>
            {canUndo && !merge.undoneAt && <UndoMerge mergeId={merge.id} />}
          </li>
        ))}
      </ul>
    </div>
  );
}

export default MergeHistory;
