'use client';

import { Button } from '@/components/ui/button';
import { describeChange } from '../describe-change';
import type { ChatMessage } from '../types';

/** Nothing is written to the graph until an officer approves it here. */
export function ProposalCard({ message, busy, onApprove, onReject }: { message: ChatMessage; busy: boolean; onApprove: () => void; onReject: () => void }) {
  return (
    <div className="w-full space-y-2 rounded-md border border-attention p-3 text-sm">
      <p className="font-medium">Proposed change to the graph. It is not saved yet.</p>
      <p className="break-words">{describeChange(message.proposal, message.resolvedNames)}</p>
      <p className="text-muted-foreground">Reason: {message.proposal?.reasoning}</p>
      <div className="flex gap-2 pt-1">
        <Button size="sm" onClick={onApprove} disabled={busy}>
          Approve change
        </Button>
        <Button size="sm" variant="outline" onClick={onReject} disabled={busy}>
          Reject
        </Button>
      </div>
    </div>
  );
}
