'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import type { AccessFile, Decision } from '../types';
import { caseName, inWords } from '../words';

const WRITTEN = {
  DENIED: { open: 'Refuse', send: 'Refuse file', label: 'Why are you refusing?' },
  INFO_REQUESTED: { open: 'Ask a question', send: 'Send question', label: 'What do you need to know?' },
} as const;

type Written = keyof typeof WRITTEN;

/** One file of a request: what is asked, where approval stands, and what you may do. */
export function FileDecision({
  file,
  busy,
  onDecide,
}: {
  file: AccessFile;
  busy: boolean;
  onDecide: (decision: Decision, reason: string) => void;
}) {
  const [writing, setWriting] = useState<Written | null>(null);
  const [reason, setReason] = useState('');
  const download = file.requestedLevel === 'DOWNLOAD';
  const open = file.status === 'PENDING' || file.status === 'INFO_REQUESTED';

  return (
    <li className="space-y-2 py-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4">
        <p className="font-medium break-all">{file.originalFileName}</p>
        <p className="text-sm text-muted-foreground">Asks to {download ? 'download' : 'view'}</p>
      </div>
      <p className="text-sm text-muted-foreground">
        {file.originatingCase ? `From ${caseName(file.originatingCase)}` : null}
        {file.classification ? `, ${inWords(file.classification).toLowerCase()} case` : null}
      </p>

      {!open && <p className="text-sm">{inWords(file.status)}{file.decidedByName ? ` by ${file.decidedByName}` : ''}</p>}
      {file.status === 'INFO_REQUESTED' && file.decisionReason && (
        <p className="text-sm text-attention">Question asked: {file.decisionReason}</p>
      )}
      {open && file.requiresTwoApprovers && (
        <p className="text-sm text-attention">
          Needs two people, one of them a supervisor or station head.{' '}
          {file.approvedBy.length === 0 ? 'Nobody has approved yet.' : `Approved by ${file.approvedBy.join(', ')}.`}
        </p>
      )}
      {open && file.needsAnotherApprover && (
        <p className="text-sm text-threat">
          Only one person can approve this file at present, so it cannot open. Its case needs a second investigator.
        </p>
      )}
      {open && !file.canDecide && (
        <p className="text-sm text-muted-foreground">
          {file.approvedBy.length > 0 ? 'Waiting for a second person.' : 'This file is for someone else to decide.'}
        </p>
      )}

      {file.canDecide && writing === null && (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" disabled={busy} onClick={() => onDecide('APPROVED', '')}>
            {download ? 'Allow download' : 'Allow viewing'}
          </Button>
          {download && (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => onDecide('APPROVED_AS_VIEW', '')}>
              Allow viewing only
            </Button>
          )}
          {(Object.keys(WRITTEN) as Written[]).map((kind) => (
            <Button key={kind} size="sm" variant="ghost" disabled={busy} onClick={() => setWriting(kind)}>
              {WRITTEN[kind].open}
            </Button>
          ))}
        </div>
      )}

      {file.canDecide && writing !== null && (
        <form
          className="max-w-xl space-y-2"
          onSubmit={(event) => {
            event.preventDefault();
            onDecide(writing, reason.trim());
          }}
        >
          <label className="block text-sm font-medium" htmlFor={`reason-${file.id}`}>{WRITTEN[writing].label}</label>
          <Textarea id={`reason-${file.id}`} value={reason} maxLength={1000} onChange={(e) => setReason(e.target.value)} />
          <div className="flex gap-2">
            <Button type="submit" size="sm" disabled={busy || reason.trim().length < 5}>{WRITTEN[writing].send}</Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setWriting(null)}>Cancel</Button>
          </div>
        </form>
      )}
    </li>
  );
}
