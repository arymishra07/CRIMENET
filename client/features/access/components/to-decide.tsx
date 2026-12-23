'use client';

import { useState } from 'react';
import type { UseQueryResult } from '@tanstack/react-query';
import type { AccessRequest, Decision } from '../types';
import { caseName, dueIn, inWords } from '../words';
import { FileDecision } from './file-decision';
import { ListState } from './list-state';

export function ToDecide({
  query,
  busy,
  onDecide,
}: {
  query: UseQueryResult<AccessRequest[]>;
  busy: boolean;
  onDecide: (requestId: string, itemId: string, decision: Decision, reason: string) => void;
}) {
  const [now] = useState(() => Date.now());
  return (
    <ListState query={query} empty="Nothing is waiting for your decision.">
      {(requests) => (
        <ul className="divide-y">
          {requests.map((request) => {
            const due = dueIn(request.slaDueAt, now);
            const { requester } = request;
            return (
              <li key={request.id} className="space-y-2 py-4 first:pt-0">
                <div className="flex flex-wrap items-baseline justify-between gap-x-4">
                  <h2 className="text-base font-semibold">{requester.name}</h2>
                  <p className={`text-sm ${due.late ? 'font-semibold text-threat' : 'text-muted-foreground'}`}>
                    {request.urgency === 'URGENT' ? 'Urgent. ' : ''}{due.text}
                  </p>
                </div>
                <p className="text-sm text-muted-foreground">
                  {[requester.role && inWords(requester.role), requester.stationName].filter(Boolean).join(', ')}
                </p>
                <p className="text-sm">
                  For {caseName(request.linkedCase)} ({inWords(request.linkedCase.offenseType).toLowerCase()}).{' '}
                  {inWords(request.purposeCode)}: “{request.justification}”
                </p>
                <ul className="divide-y border-y">
                  {request.items.map((file) => (
                    <FileDecision
                      key={file.id}
                      file={file}
                      busy={busy}
                      onDecide={(decision, reason) => onDecide(request.id, file.id, decision, reason)}
                    />
                  ))}
                </ul>
              </li>
            );
          })}
        </ul>
      )}
    </ListState>
  );
}
