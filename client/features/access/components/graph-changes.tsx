'use client';

import type { UseQueryResult } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { describeChange } from '@/features/agent-chat/describe-change';
import { WhoApproves } from '@/features/cases/components/who-approves';
import type { GraphChange } from '../types';
import { at } from '../words';
import { ListState } from './list-state';

/** Changes officers proposed from the case chat. Nothing is in the graph until one is approved. */
export function GraphChanges({
  query,
  busy,
  onDecide,
}: {
  query: UseQueryResult<GraphChange[]>;
  busy: boolean;
  onDecide: (threadId: string, decision: 'approve' | 'reject') => void;
}) {
  return (
    <ListState query={query} empty="No change to the graph is waiting for you.">
      {(changes) => (
        <ul className="divide-y">
          {changes.map((change) => (
            <li key={change.threadId} className="space-y-1 py-4 text-sm first:pt-0">
              <h2 className="text-base font-semibold">{describeChange(change.proposal, change.resolvedNames)}</h2>
              <p className="text-muted-foreground">
                {change.firNumber ?? 'Case'} · asked by {change.requestedBy} on {at(change.requestedAt)}
              </p>
              <p className="break-words">{change.reasoning}</p>
              {!change.mayApprove && (
                <>
                  <p>You asked for this change, so somebody else has to approve it.</p>
                  <WhoApproves caseId={change.caseId} />
                </>
              )}
              <div className="flex gap-2 pt-2">
                {change.mayApprove && (
                  <Button size="sm" disabled={busy} onClick={() => onDecide(change.threadId, 'approve')}>
                    Approve change
                  </Button>
                )}
                <Button size="sm" variant="outline" disabled={busy} onClick={() => onDecide(change.threadId, 'reject')}>
                  {change.mayApprove ? 'Reject' : 'Take back'}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </ListState>
  );
}
